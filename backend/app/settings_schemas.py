"""系统设置模块的请求/响应模型：Webhook 连接测试与模型发现。"""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, SecretStr


class WebhookTestRequest(BaseModel):
    """Webhook 测试请求：目标渠道与回调地址。"""

    model_config = ConfigDict(extra="forbid")

    channel: Literal["wechatWork", "feishu", "dingtalk"]
    webhookUrl: str = Field(min_length=1, max_length=2048)


class WebhookTestResponse(BaseModel):
    """Webhook 测试结果：成功与否及提示信息。"""

    success: bool
    message: str


class ModelCatalogRequest(BaseModel):
    """使用设置表单当前填写的连接信息，不要求先保存。"""

    model_config = ConfigDict(extra="forbid")

    baseUrl: str = Field(max_length=2048)
    apiKey: SecretStr


class ModelCatalogResponse(BaseModel):
    """只返回可作为默认模型保存的模型 ID，不透传上游响应。"""

    models: list[str]
