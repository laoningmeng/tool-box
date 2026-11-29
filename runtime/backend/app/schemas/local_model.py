"""本地大模型接口的请求体。

字段用 camelCase（与 Electron 渲染层的 TS 类型同名），
默认值都给了，外部用 REST 调用时只传必要的即可。
"""

from __future__ import annotations

from pydantic import BaseModel, Field


class LocalModelPathRequest(BaseModel):
    """只需要模型路径的操作（补齐文件等）。"""

    modelDir: str = Field(default="", description="模型目录，或 model.safetensors 的完整路径")


class XiaomiOcrLoadRequest(LocalModelPathRequest):
    device: str = Field(default="auto", description="auto | cuda | cpu")


class XiaomiOcrInferRequest(XiaomiOcrLoadRequest):
    imagePath: str = Field(default="", description="本地图片路径（与 imageBase64 二选一）")
    imageBase64: str = Field(default="", description="base64 或 dataURL，方便纯 REST 调用")
    preset: str = Field(default="", description="document | text | table | formula | kie")
    prompt: str = Field(default="", description="自定义提示词，优先于 preset")
    maxNewTokens: int = Field(default=4096, ge=16, le=16384)
    autoLoad: bool = Field(default=True, description="模型未加载时是否自动先加载")
