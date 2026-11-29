"""本地大模型接口（REST）。

前缀：``/api/local-models``，与其他接口一样必须带 ``X-App-Token``。

    GET  /api/local-models                     支持的模型清单
    GET  /api/local-models/xiaomi-ocr/status   文件 / 依赖 / 加载状态
    POST /api/local-models/xiaomi-ocr/load     把模型读进显存
    POST /api/local-models/xiaomi-ocr/unload   释放模型
    POST /api/local-models/xiaomi-ocr/fill-files  补齐 config/tokenizer
    POST /api/local-models/xiaomi-ocr/infer    识图，返回文本

Electron 主进程走的是同一套接口，页面上的 curl 示例可以直接抄。
"""

from __future__ import annotations

from fastapi import APIRouter, Query

from app.core.responses import ok, ok_list
from app.schemas.local_model import (
    LocalModelPathRequest,
    XiaomiOcrInferRequest,
    XiaomiOcrLoadRequest,
)
from app.services.xiaomi_ocr import MODEL_ID, MODEL_NAME, MODEL_PAGE, MODEL_REPO, xiaomi_ocr

router = APIRouter(prefix="/local-models", tags=["本地大模型"])


@router.get("", summary="支持的本地模型清单")
def list_local_models() -> dict[str, object]:
    return ok_list(
        [
            {
                "id": MODEL_ID,
                "name": MODEL_NAME,
                "repo": MODEL_REPO,
                "pageUrl": MODEL_PAGE,
                "capabilities": ["document-parsing", "ocr", "table", "formula", "kie", "vqa"],
                "statusPath": f"/api/local-models/{MODEL_ID}/status",
                "inferPath": f"/api/local-models/{MODEL_ID}/infer",
            }
        ]
    )


@router.get("/xiaomi-ocr/status", summary="模型与运行环境状态")
def xiaomi_ocr_status(
    modelDir: str = Query(default="", description="模型目录或权重文件路径"),
    device: str = Query(default="auto", description="auto | cuda | cpu"),
    deep: int = Query(default=0, ge=0, le=1, description="1 = 额外探测 CUDA（会 import torch，较慢）"),
) -> dict[str, object]:
    return ok(xiaomi_ocr.inspect(modelDir, device, deep=bool(deep)))


@router.get("/xiaomi-ocr/runtime", summary="模型加载状态")
def xiaomi_ocr_runtime() -> dict[str, object]:
    return ok(xiaomi_ocr.runtime())


@router.post("/xiaomi-ocr/load", summary="加载模型")
def xiaomi_ocr_load(payload: XiaomiOcrLoadRequest) -> dict[str, object]:
    return ok(xiaomi_ocr.load(payload.modelDir, payload.device))


@router.post("/xiaomi-ocr/unload", summary="卸载模型")
def xiaomi_ocr_unload() -> dict[str, object]:
    return ok(xiaomi_ocr.unload())


@router.post("/xiaomi-ocr/fill-files", summary="补齐配置与分词器文件")
def xiaomi_ocr_fill(payload: LocalModelPathRequest) -> dict[str, object]:
    return ok(xiaomi_ocr.fill_files(payload.modelDir))


@router.post("/xiaomi-ocr/infer", summary="识图（整页解析 / 文本 / 表格 / 公式 / KIE）")
def xiaomi_ocr_infer(payload: XiaomiOcrInferRequest) -> dict[str, object]:
    return ok(
        xiaomi_ocr.infer(
            raw_path=payload.modelDir,
            image_path=payload.imagePath,
            image_base64=payload.imageBase64,
            preset=payload.preset,
            prompt=payload.prompt,
            max_new_tokens=payload.maxNewTokens,
            device_pref=payload.device,
            auto_load=payload.autoLoad,
        )
    )
