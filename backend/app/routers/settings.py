"""系统设置路由：读写全局配置、测试 Webhook 和查询可用模型。"""

from typing import Annotated

from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import ValidationError
from sqlalchemy.orm import Session

from ..dependencies import get_current_user, get_session
from ..schemas import SystemSettings
from ..services import model_catalog, settings, webhooks
from ..settings_schemas import (
    ModelCatalogRequest,
    ModelCatalogResponse,
    WebhookTestRequest,
    WebhookTestResponse,
)

router = APIRouter(prefix="/api/v1/settings", tags=["settings"])


@router.get("", response_model=SystemSettings)
def get_system_settings(
    session: Annotated[Session, Depends(get_session)],
) -> dict:
    """GET /api/v1/settings：读取平台全局配置。"""
    return settings.get_settings(session)


@router.post("", response_model=SystemSettings)
def replace_system_settings(
    payload: SystemSettings, session: Annotated[Session, Depends(get_session)]
) -> dict:
    """POST /api/v1/settings：整体替换平台配置。"""
    return settings.replace_settings(session, payload)


@router.post("/test-webhook", response_model=WebhookTestResponse)
def test_webhook_connection(payload: WebhookTestRequest) -> dict:
    """POST /test-webhook：发送测试消息验证 Webhook 可用性。"""
    return webhooks.test_connection(payload)


@router.post(
    "/models",
    response_model=ModelCatalogResponse,
    dependencies=[Depends(get_current_user)],
)
async def discover_models(payload: Annotated[object, Body()]) -> ModelCatalogResponse:
    """查询当前连接可见的模型，不修改已保存的系统设置。"""
    # FastAPI 默认校验错误可能回显整个请求体，自行校验以免把密钥返回给调用方。
    try:
        connection = ModelCatalogRequest.model_validate(payload)
    except ValidationError:
        raise HTTPException(status_code=422, detail="请填写有效的 Base URL 和 API Key") from None
    return ModelCatalogResponse(models=await model_catalog.list_models(connection))
