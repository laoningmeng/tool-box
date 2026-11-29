"""Xiaomi-OCR-0 本地推理服务。

模型：https://www.modelscope.cn/models/xiaomi-research/Xiaomi-OCR-0
（Qwen3.5-0.8B 为底座、面向文档解析与 OCR 理解的视觉语言模型）

设计要点：

- **不在导入期 import torch**。torch 初始化要几秒，后端健康检查不能被拖慢；
  依赖探测与模型加载都放在真正需要时（``probe_env`` / ``load``）。
- **模型常驻**。加载一次 1.7GB 权重很慢，之后的请求复用同一个
  ``processor`` + ``model``；显存不够时调用方可以主动 ``unload``。
- **单线程生成**。同一时刻只跑一次推理（``_generate_lock``），
  避免两个请求同时抢显存。
- 路径由调用方（Electron 主进程）每次传进来，后端只把它当参数，
  不在后端再存一份配置，避免两处配置打架。
"""

from __future__ import annotations

import base64
import gc
import importlib.metadata
import json
import threading
import time
import urllib.request
from pathlib import Path
from typing import Any

from app.core.config import get_settings
from app.core.errors import BadRequestError, ConflictError, ServiceUnavailableError
from app.core.logging import get_logger

logger = get_logger("app.xiaomi_ocr")

MODEL_ID = "xiaomi-ocr"
MODEL_NAME = "Xiaomi-OCR-0"
MODEL_REPO = "xiaomi-research/Xiaomi-OCR-0"
MODEL_PAGE = f"https://www.modelscope.cn/models/{MODEL_REPO}"
MODELSCOPE_RAW = f"https://modelscope.cn/models/{MODEL_REPO}/resolve/master"

# 权重之外必须齐全的文件：config 决定网络结构，tokenizer/processor 决定输入怎么切
CONFIG_FILES: tuple[dict[str, Any], ...] = (
    {
        "name": "config.json",
        "required": True,
        "hint": "模型结构配置，缺失时无法 from_pretrained",
    },
    {
        "name": "processor_config.json",
        "required": True,
        "hint": "图像预处理参数（patch / merge size）",
    },
    {
        "name": "tokenizer.json",
        "required": True,
        "hint": "分词器词表，约 20MB",
    },
    {
        "name": "tokenizer_config.json",
        "required": False,
        "hint": "chat template 与特殊 token",
    },
    {
        "name": "chat_template.jinja",
        "required": False,
        "hint": "对话模板，缺失时用 tokenizer_config 里的默认值",
    },
)

# 官方 README 的任务提示词
PROMPT_PRESETS: tuple[dict[str, str], ...] = (
    {
        "key": "document",
        "label": "整页解析（Markdown + OTSL 表格 + LaTeX 公式）",
        "prompt": (
            "Extract all information from the main body of the document image and represent it "
            "in markdown format, ignoring headers and footers. Tables should be expressed in OTSL "
            "format, formulas in the document should be represented using LATEX format, and the "
            "parsing should be organized according to the reading order."
        ),
    },
    {
        "key": "text",
        "label": "纯文本转写",
        "prompt": "Extract the text in the image.",
    },
    {
        "key": "table",
        "label": "表格转 OTSL",
        "prompt": "Parse the table in the image into OTSL.",
    },
    {
        "key": "formula",
        "label": "公式转 LaTeX",
        "prompt": "Identify the formula in the image and represent it using LATEX format.",
    },
    {
        "key": "kie",
        "label": "关键信息抽取（JSON）",
        "prompt": (
            "Extract key information in the image\n\n"
            "Please output the key information in JSON format according to the following schema:\n"
            "{\n"
            '    "title": "",\n'
            '    "date": "",\n'
            '    "total_amount": ""\n'
            "}"
        ),
    },
)

PRESET_KEYS = {preset["key"] for preset in PROMPT_PRESETS}
IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff"}


def _pkg_version(name: str) -> str:
    try:
        return importlib.metadata.version(name)
    except importlib.metadata.PackageNotFoundError:
        return ""


def _resolve_model_dir(raw: str) -> Path:
    """允许传目录，也允许直接传 model.safetensors 文件路径。"""
    text = (raw or "").strip().strip('"')
    if not text:
        return Path()
    path = Path(text).expanduser()
    if path.is_file():
        return path.parent
    return path


def _find_weight(model_dir: Path) -> Path | None:
    if not model_dir.is_dir():
        return None
    single = model_dir / "model.safetensors"
    if single.is_file():
        return single
    shards = sorted(model_dir.glob("*.safetensors"))
    if shards:
        return shards[0]
    return None


def _file_bytes(path: Path) -> int:
    try:
        return path.stat().st_size
    except OSError:
        return 0


class XiaomiOcrService:
    """进程内单例：保存模型/处理器句柄与运行状态。"""

    def __init__(self) -> None:
        self._model: Any = None
        self._processor: Any = None
        self._model_dir: str = ""
        self._device: str = ""
        self._dtype: str = ""
        self._state: str = "idle"  # idle | loading | ready | error
        self._last_error: str = ""
        self._load_seconds: float = 0.0
        self._loaded_at: str = ""
        self._request_count: int = 0
        self._last_infer_ms: float = 0.0
        self._state_lock = threading.Lock()
        self._generate_lock = threading.Lock()
        self._env_cache: dict[str, Any] | None = None

    # ------------------------------------------------------------------ 探测

    def probe_env(self, force: bool = False) -> dict[str, Any]:
        """探测内置 Python 里的推理依赖；import torch 较慢，结果缓存。"""
        if self._env_cache and not force:
            return self._env_cache

        info: dict[str, Any] = {
            "pythonVersion": "",
            "torch": _pkg_version("torch"),
            "transformers": _pkg_version("transformers"),
            "torchvision": _pkg_version("torchvision"),
            "pillow": _pkg_version("pillow"),
            "cudaAvailable": False,
            "cudaDevice": "",
            "cudaVersion": "",
            "device": "cpu",
            "dtype": "float32",
            "missing": [],
            "error": "",
        }
        import platform

        info["pythonVersion"] = platform.python_version()
        if not info["torch"]:
            info["missing"].append("torch")
        if not info["transformers"]:
            info["missing"].append("transformers")
        if not info["torchvision"]:
            info["missing"].append("torchvision")
        if not info["pillow"]:
            info["missing"].append("pillow")

        if info["torch"]:
            try:
                import torch  # 只在探测 GPU 时导入

                info["cudaAvailable"] = bool(torch.cuda.is_available())
                info["cudaVersion"] = getattr(torch.version, "cuda", "") or ""
                if info["cudaAvailable"]:
                    info["device"] = "cuda"
                    info["dtype"] = "float16"
                    try:
                        info["cudaDevice"] = torch.cuda.get_device_name(0)
                    except Exception:  # noqa: BLE001 - 取不到名字不影响可用性
                        info["cudaDevice"] = "CUDA"
            except Exception as error:  # noqa: BLE001 - 依赖装坏了也要能显示
                info["error"] = f"import torch 失败：{error}"
                logger.warning("import torch 失败: %s", error)

        if info["missing"]:
            info["error"] = info["error"] or (
                "内置 Python 缺少推理依赖：" + ", ".join(info["missing"])
            )
        self._env_cache = info
        return info

    def _resolve_device(self, preference: str, env: dict[str, Any]) -> tuple[str, str]:
        """返回 (device, dtype)。auto 优先 CUDA，没有就退回 CPU。"""
        preference = (preference or "auto").lower()
        if preference not in {"auto", "cuda", "cpu"}:
            preference = "auto"
        if preference == "cpu" or not env.get("cudaAvailable"):
            return "cpu", "float32"
        return "cuda", "float16"

    # ------------------------------------------------------------------ 状态

    def inspect(self, raw_path: str, device_pref: str = "auto", deep: bool = False) -> dict[str, Any]:
        model_dir = _resolve_model_dir(raw_path)
        weight = _find_weight(model_dir) if model_dir else None
        weight_bytes = _file_bytes(weight) if weight else 0

        files: list[dict[str, Any]] = []
        for entry in CONFIG_FILES:
            target = model_dir / entry["name"] if model_dir else None
            files.append(
                {
                    "name": entry["name"],
                    "required": bool(entry["required"]),
                    "present": bool(target and target.is_file()),
                    "bytes": _file_bytes(target) if target else 0,
                    "hint": entry["hint"],
                }
            )
        files.insert(
            0,
            {
                "name": weight.name if weight else "model.safetensors",
                "required": True,
                "present": bool(weight),
                "bytes": weight_bytes,
                "hint": "模型权重（约 1.7GB），需自行下载，后端不会自动拉取",
            },
        )

        files_ready = bool(weight) and all(
            item["present"] for item in files if item["required"]
        )

        notes: list[str] = []
        if not raw_path.strip():
            notes.append("还没有配置模型存储路径，请先选择 model.safetensors 所在目录。")
        elif not model_dir.exists():
            notes.append(f"路径不存在：{model_dir}")
        elif not files_ready:
            missing = [item["name"] for item in files if item["required"] and not item["present"]]
            notes.append(
                "缺少必需文件：" + "、".join(missing) + "。点「补齐配置与分词器」可从 ModelScope 下载。"
            )
        if weight and weight_bytes < 1024 * 1024 * 100:
            notes.append("权重文件小于 100MB，可能没下载完整。")

        env = self.probe_env() if deep else None
        if env is None:
            env = self._env_cache
        reported = self.runtime()

        device, dtype = ("", "")
        if env:
            device, dtype = self._resolve_device(device_pref, env)
            if device == "cpu" and env.get("cudaAvailable") and device_pref == "cuda":
                notes.append("配置要求 CUDA，但当前不可用，已退回 CPU。")
            if env.get("missing"):
                notes.append(
                    "内置 Python 缺少依赖："
                    + "、".join(env["missing"])
                    + "。执行 `npm run setup:ocr` 安装（首次约 3GB）。"
                )
        if reported["state"] == "ready" and reported["modelDir"] != str(model_dir):
            notes.append("已加载的模型路径与当前配置不一致，重新加载后才会用新路径。")

        ready = files_ready and bool(env and not env.get("missing"))
        return {
            "id": MODEL_ID,
            "name": MODEL_NAME,
            "repo": MODEL_REPO,
            "pageUrl": MODEL_PAGE,
            "configuredPath": raw_path,
            "modelDir": str(model_dir) if raw_path.strip() else "",
            "dirExists": bool(model_dir and model_dir.exists()),
            "weightPath": str(weight) if weight else "",
            "weightBytes": weight_bytes,
            "files": files,
            "filesReady": files_ready,
            "ready": ready,
            "notes": notes,
            "presets": [dict(item) for item in PROMPT_PRESETS],
            "env": env,
            "runtime": reported,
            "checkedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        }

    def runtime(self) -> dict[str, Any]:
        return {
            "state": self._state,
            "modelDir": self._model_dir,
            "device": self._device,
            "dtype": self._dtype,
            "loadedAt": self._loaded_at,
            "loadSeconds": round(self._load_seconds, 2),
            "lastError": self._last_error,
            "requestCount": self._request_count,
            "lastInferMs": round(self._last_infer_ms, 1),
        }

    # ------------------------------------------------------------------ 加载

    def _require_files(self, model_dir: Path) -> None:
        if not model_dir or not model_dir.exists():
            raise BadRequestError(f"模型路径不存在：{model_dir or '(未配置)'}")
        missing = [entry["name"] for entry in CONFIG_FILES if not (model_dir / entry["name"]).is_file()]
        if not _find_weight(model_dir):
            missing.insert(0, "model.safetensors")
        if missing:
            raise ServiceUnavailableError(
                "模型文件不完整：" + "、".join(missing) + "；可在页面上点「补齐配置与分词器」",
                details={"missing": missing},
            )

    def load(self, raw_path: str, device_pref: str = "auto") -> dict[str, Any]:
        model_dir = _resolve_model_dir(raw_path)
        self._require_files(model_dir)

        with self._state_lock:
            if self._state == "loading":
                raise ConflictError("模型正在加载中，请稍候")
            if self._state == "ready" and self._model is not None and self._model_dir == str(model_dir):
                return self.runtime()
            self._state = "loading"
            self._last_error = ""

        started = time.perf_counter()
        try:
            env = self.probe_env(force=True)
            if env.get("missing"):
                raise ServiceUnavailableError(
                    "内置 Python 缺少推理依赖：" + "、".join(env["missing"]),
                    details={"missing": env["missing"], "hint": "执行 npm run setup:ocr"},
                )
            device, dtype = self._resolve_device(device_pref, env)

            import torch
            from transformers import AutoModelForImageTextToText, AutoProcessor

            torch_dtype = torch.float16 if dtype == "float16" else torch.float32
            logger.info("加载 Xiaomi-OCR-0：%s device=%s dtype=%s", model_dir, device, dtype)

            processor = AutoProcessor.from_pretrained(str(model_dir), local_files_only=True)
            try:
                model = AutoModelForImageTextToText.from_pretrained(
                    str(model_dir),
                    dtype=torch_dtype,
                    local_files_only=True,
                )
            except TypeError:
                # 旧版 transformers 用 torch_dtype
                model = AutoModelForImageTextToText.from_pretrained(
                    str(model_dir),
                    torch_dtype=torch_dtype,
                    local_files_only=True,
                )
            model = model.to(device).eval()

            with self._state_lock:
                self._model = model
                self._processor = processor
                self._model_dir = str(model_dir)
                self._device = device
                self._dtype = dtype
                self._state = "ready"
                self._load_seconds = time.perf_counter() - started
                self._loaded_at = time.strftime("%Y-%m-%dT%H:%M:%S%z")
            logger.info(
                "Xiaomi-OCR-0 就绪：device=%s 用时 %.1fs", device, self._load_seconds
            )
            return self.runtime()
        except Exception as error:  # noqa: BLE001 - 统一转成可读错误
            with self._state_lock:
                self._state = "error"
                self._last_error = str(error)
            self._model = None
            self._processor = None
            logger.exception("加载 Xiaomi-OCR-0 失败")
            if isinstance(error, ServiceUnavailableError):
                raise
            raise ServiceUnavailableError(f"加载模型失败：{error}") from error

    def unload(self) -> dict[str, Any]:
        with self._state_lock:
            self._model = None
            self._processor = None
            self._model_dir = ""
            self._device = ""
            self._dtype = ""
            self._state = "idle"
            self._last_error = ""
        gc.collect()
        try:
            import torch

            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except Exception:  # noqa: BLE001 - 没装 torch 也能卸载干净
            pass
        logger.info("Xiaomi-OCR-0 已卸载")
        return self.runtime()

    # ------------------------------------------------------------------ 推理

    def _prepare_image(self, image_path: str, image_base64: str) -> Path:
        if image_base64:
            raw = image_base64.split(",", 1)[-1]
            try:
                data = base64.b64decode(raw, validate=True)
            except Exception as error:  # noqa: BLE001
                raise BadRequestError(f"imageBase64 不是合法的 base64：{error}") from error
            target = get_settings().resolved_data_dir / "ocr-tmp" / f"upload-{int(time.time() * 1000)}.png"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            return target

        text = (image_path or "").strip().strip('"')
        if not text:
            raise BadRequestError("请提供 imagePath 或 imageBase64")
        path = Path(text).expanduser()
        if not path.is_file():
            raise BadRequestError(f"图片不存在：{path}")
        if path.suffix.lower() not in IMAGE_SUFFIXES:
            raise BadRequestError(f"不支持的图片格式：{path.suffix}")
        return path

    def _build_prompt(self, preset: str, prompt: str) -> tuple[str, str]:
        key = (preset or "").strip().lower()
        text = (prompt or "").strip()
        if text:
            return (key if key in PRESET_KEYS else "custom"), text
        if key not in PRESET_KEYS:
            key = "document"
        for item in PROMPT_PRESETS:
            if item["key"] == key:
                return key, item["prompt"]
        return "document", PROMPT_PRESETS[0]["prompt"]

    def infer(
        self,
        *,
        raw_path: str,
        image_path: str = "",
        image_base64: str = "",
        preset: str = "",
        prompt: str = "",
        max_new_tokens: int = 4096,
        device_pref: str = "auto",
        auto_load: bool = True,
    ) -> dict[str, Any]:
        image_file = self._prepare_image(image_path, image_base64)
        preset_key, prompt_text = self._build_prompt(preset, prompt)
        tokens_limit = max(16, min(16384, int(max_new_tokens or 4096)))

        model_dir = _resolve_model_dir(raw_path)
        if not (self._state == "ready" and self._model_dir == str(model_dir)):
            if not auto_load:
                raise ServiceUnavailableError("模型尚未加载，请先加载模型")
            self.load(raw_path, device_pref)

        import torch
        from PIL import Image

        started = time.perf_counter()
        with self._generate_lock:
            processor = self._processor
            model = self._model
            if processor is None or model is None:
                raise ServiceUnavailableError("模型句柄丢失，请重新加载")

            image = Image.open(image_file).convert("RGB")
            messages = [
                {
                    "role": "user",
                    "content": [
                        {"type": "image", "image": image},
                        {"type": "text", "text": prompt_text},
                    ],
                }
            ]
            inputs = processor.apply_chat_template(
                messages,
                tokenize=True,
                add_generation_prompt=True,
                return_dict=True,
                return_tensors="pt",
            )
            inputs = {key: value.to(self._device) for key, value in inputs.items() if hasattr(value, "to")}
            prompt_tokens = int(inputs["input_ids"].shape[-1])

            with torch.inference_mode():
                output = model.generate(**inputs, max_new_tokens=tokens_limit, do_sample=False)

            new_tokens = output[:, prompt_tokens:]
            text = processor.batch_decode(new_tokens, skip_special_tokens=True)[0]
            elapsed = (time.perf_counter() - started) * 1000

        self._request_count += 1
        self._last_infer_ms = elapsed
        logger.info(
            "OCR 完成：%s -> %d 字，%.1fs", image_file.name, len(text), elapsed / 1000
        )
        return {
            "text": text.strip(),
            "preset": preset_key,
            "prompt": prompt_text,
            "imagePath": str(image_file),
            "imageBytes": _file_bytes(image_file),
            "device": self._device,
            "dtype": self._dtype,
            "modelDir": self._model_dir,
            "elapsedMs": round(elapsed, 1),
            "promptTokens": prompt_tokens,
            "outputTokens": int(new_tokens.shape[-1]),
            "maxNewTokens": tokens_limit,
            "finishedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        }

    # -------------------------------------------------------------- 补文件

    def fill_files(self, raw_path: str) -> dict[str, Any]:
        """从 ModelScope 下载缺的配置/分词器文件（不下载权重）。"""
        model_dir = _resolve_model_dir(raw_path)
        if not raw_path.strip():
            raise BadRequestError("请先配置模型存储路径")
        model_dir.mkdir(parents=True, exist_ok=True)

        downloaded: list[str] = []
        skipped: list[str] = []
        failed: list[dict[str, str]] = []
        for entry in CONFIG_FILES:
            name = entry["name"]
            target = model_dir / name
            if target.is_file() and target.stat().st_size > 0:
                skipped.append(name)
                continue
            url = f"{MODELSCOPE_RAW}/{name}"
            try:
                request = urllib.request.Request(url, headers={"User-Agent": "toolbox/1.0"})
                with urllib.request.urlopen(request, timeout=120) as response:
                    data = response.read()
                if not data:
                    raise ValueError("下载内容为空")
                if name.endswith(".json"):
                    json.loads(data.decode("utf-8"))  # 校验没被 CDN 换成错误页
                temp = target.with_suffix(target.suffix + ".tmp")
                temp.write_bytes(data)
                temp.replace(target)
                downloaded.append(name)
                logger.info("已补齐 %s（%.1fMB）", name, len(data) / 1024 / 1024)
            except Exception as error:  # noqa: BLE001 - 单个文件失败不影响其它
                failed.append({"name": name, "error": str(error)})
                logger.warning("补齐 %s 失败: %s", name, error)

        return {
            "ok": not failed,
            "modelDir": str(model_dir),
            "downloaded": downloaded,
            "skipped": skipped,
            "failed": failed,
        }


xiaomi_ocr = XiaomiOcrService()
