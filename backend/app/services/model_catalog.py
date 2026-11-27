"""查询 OpenAI 兼容模型目录，并限制由设置表单触发的出站访问。"""

import asyncio
import ipaddress
import json
import socket

import httpx
from fastapi import HTTPException

from ..settings_schemas import ModelCatalogRequest


MAX_RESPONSE_BYTES = 1024 * 1024
LOOKUP_TIMEOUT_SECONDS = 8


async def _public_address(endpoint: httpx.URL) -> str:
    """解析模型服务地址；所有 DNS 结果都必须是公网单播地址。"""
    port = endpoint.port if endpoint.port is not None else 443
    if not 1 <= port <= 65535:
        raise HTTPException(status_code=422, detail="LLM Base URL 端口无效")
    try:
        records = await asyncio.get_running_loop().getaddrinfo(
            endpoint.raw_host.decode("ascii"), port, type=socket.SOCK_STREAM
        )
    except OSError as error:
        raise HTTPException(status_code=422, detail="无法解析模型服务地址") from error
    addresses = [ipaddress.ip_address(record[4][0]) for record in records]
    if not addresses or any(
        not address.is_global or address.is_multicast or address.is_reserved
        for address in addresses
    ):
        raise HTTPException(status_code=422, detail="自动获取模型仅支持公网 HTTPS 地址")
    # 优先使用 IPv4，兼容服务端没有 IPv6 出站连接的部署。
    return str(next((address for address in addresses if address.version == 4), addresses[0]))


def _parse_model_ids(body: bytearray) -> list[str]:
    """解析兼容模型目录，过滤无法作为默认模型保存的 ID。"""
    try:
        result = json.loads(body)
    except (ValueError, RecursionError) as error:
        raise HTTPException(status_code=502, detail="模型服务未返回有效的模型列表") from error
    if not isinstance(result, dict) or not isinstance(result.get("data"), list):
        raise HTTPException(status_code=502, detail="模型服务未返回有效的模型列表")
    model_ids = (item.get("id") for item in result["data"] if isinstance(item, dict))
    return sorted({
        model_id
        for model_id in model_ids
        if isinstance(model_id, str)
        and model_id.strip()
        and model_id.isprintable()
        and len(model_id) <= 128
    })


async def list_models(payload: ModelCatalogRequest) -> list[str]:
    """使用 Bearer Key 请求 Base URL 下的 /models，仅提取可保存的模型 ID。"""
    api_key = payload.apiKey.get_secret_value().strip()
    if not api_key or len(api_key) > 4096 or not api_key.isascii() or any(
        not character.isprintable() or character.isspace() for character in api_key
    ):
        raise HTTPException(status_code=422, detail="请输入有效的 LLM API Key")
    url_error = "请输入公网 HTTPS Base URL，不要包含凭据、查询参数或片段"
    try:
        base_url = httpx.URL(payload.baseUrl.strip())
    except httpx.InvalidURL as error:
        raise HTTPException(status_code=422, detail=url_error) from error
    if (
        base_url.scheme != "https"
        or not base_url.host
        or base_url.userinfo
        or base_url.query
        or base_url.fragment
    ):
        raise HTTPException(status_code=422, detail=url_error)
    normalized_url = base_url.copy_with(query=None, fragment=None)
    endpoint = httpx.URL(f"{str(normalized_url).rstrip('/')}/models")

    try:
        async with asyncio.timeout(LOOKUP_TIMEOUT_SECONDS):
            address = await _public_address(endpoint)
            # 将连接固定到已验证的 IP，保留原域名用于证书验证和虚拟主机路由。
            async with httpx.AsyncClient(trust_env=False, follow_redirects=False) as client:
                async with client.stream(
                    "GET",
                    endpoint.copy_with(host=address),
                    headers={
                        "Host": endpoint.netloc.decode("ascii"),
                        "Authorization": f"Bearer {api_key}",
                        # 限制原始响应体大小，不解压服务端返回的数据。
                        "Accept-Encoding": "identity",
                    },
                    extensions={"sni_hostname": endpoint.raw_host.decode("ascii")},
                ) as response:
                    if not response.is_success:
                        # 只显示状态码，避免上游错误页或回显的凭据进入设置页面及日志。
                        raise HTTPException(
                            status_code=502,
                            detail=f"模型服务返回 HTTP {response.status_code}，请检查 Base URL 和 API Key",
                        )
                    body = bytearray()
                    async for chunk in response.aiter_raw():
                        if len(body) + len(chunk) > MAX_RESPONSE_BYTES:
                            raise HTTPException(status_code=502, detail="模型列表响应过大")
                        body.extend(chunk)
    except (TimeoutError, httpx.TimeoutException) as error:
        raise HTTPException(status_code=504, detail="获取模型列表超时") from error
    except httpx.HTTPError as error:
        raise HTTPException(status_code=502, detail="无法连接模型服务，请检查 Base URL") from error

    return _parse_model_ids(body)
