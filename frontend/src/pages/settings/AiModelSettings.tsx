/**
 * AI 模型设置：根据尚未保存的连接信息查询模型目录，默认模型仍由用户选择。
 */
import { Button, Form, Input, Select } from 'antd';
import { useEffect, useRef, useState } from 'react';
import type { ModelCatalogInput, SystemSettings } from '../../services/contracts';
import { usePlatformService } from '../../services/PlatformServiceContext';

interface AiModelSettingsProps {
  active: boolean;
  savedConnection?: ModelCatalogInput;
}

/** 提取可用于发现模型的 HTTPS 服务来源，不接受含凭据、查询参数或片段的地址。 */
function discoveryOrigin(baseUrl: string): string {
  try {
    const url = new URL(baseUrl);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) {
      return url.origin;
    }
  } catch {
    return '';
  }
  return '';
}

/** 更换来源时不允许自动使用原服务的密钥，手动配置的 HTTP 地址也遵循同一规则。 */
function needsReplacementKey(
  { baseUrl, apiKey }: ModelCatalogInput,
  savedConnection?: ModelCatalogInput,
): boolean {
  if (!savedConnection || !apiKey.trim() || apiKey.trim() !== savedConnection.apiKey.trim()) {
    return false;
  }
  try {
    return new URL(baseUrl).origin !== new URL(savedConnection.baseUrl).origin;
  } catch {
    return false;
  }
}

/** 可见时自动刷新目录；切换服务时等用户提供新服务的密钥。 */
export function AiModelSettings({ active, savedConnection }: AiModelSettingsProps) {
  const form = Form.useFormInstance<SystemSettings>();
  const service = usePlatformService();
  const baseUrl = Form.useWatch(['ai', 'baseUrl'], form)?.trim() ?? '';
  const apiKey = Form.useWatch(['ai', 'apiKey'], form)?.trim() ?? '';
  const defaultModel = Form.useWatch(['ai', 'defaultModel'], form);
  const [editingConnection, setEditingConnection] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const [catalog, setCatalog] = useState<{ models: string[]; error?: string } | null>(null);
  const lastDiscovery = useRef<ModelCatalogInput>();

  const origin = discoveryOrigin(baseUrl);
  const connection = { baseUrl, apiKey };
  const needsNewKey = needsReplacementKey(connection, savedConnection) ||
    needsReplacementKey(connection, lastDiscovery.current);
  const canDiscover = !!origin && !!apiKey && !editingConnection && !needsNewKey;

  useEffect(() => {
    setCatalog(null);
    if (!active || !canDiscover) return;

    // 等输入稳定再查询；忽略取消或被更新的响应，防止旧服务的选项覆盖新列表。
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const requestedConnection = { baseUrl, apiKey };
      lastDiscovery.current = requestedConnection;
      void service.listAiModels(requestedConnection, controller.signal)
        .then(({ models }) => {
          if (!controller.signal.aborted) setCatalog({ models });
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) {
            setCatalog({
              models: [],
              error: error instanceof Error ? error.message : '获取模型列表失败',
            });
          }
        });
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [active, canDiscover, apiKey, baseUrl, refreshCount, service]);

  const models = canDiscover ? catalog?.models ?? [] : [];
  const loading = active && canDiscover && catalog === null;
  const canRetry = canDiscover && catalog !== null && models.length === 0;
  const manualEntry = canRetry || (!!baseUrl && !origin);
  // 不覆盖已选模型；服务目录变化时提醒用户确认默认模型。
  let status = '填写 Base URL 和 API Key 后自动获取模型';
  if (editingConnection) status = '完成连接信息编辑后自动获取模型';
  else if (baseUrl && !origin) status = '自动获取仅支持公网 HTTPS Base URL，可手动填写模型 ID';
  else if (needsNewKey) status = '服务地址已更换，请填写新服务的 API Key';
  else if (loading) status = '正在获取模型列表…';
  else if (catalog?.error) status = `${catalog.error}。也可手动填写模型 ID`;
  else if (canRetry) status = '服务未返回可用模型，可手动填写模型 ID';
  else if (models.length) {
    status = defaultModel && !models.includes(defaultModel)
      ? '当前默认模型不在服务返回的列表中，请重新选择'
      : `已获取 ${models.length} 个模型`;
  }

  return (
    <div className="settings-form-grid">
      <Form.Item
        name={['ai', 'baseUrl']}
        label="LLM Base URL"
        rules={[
          { required: true, message: '请输入 LLM Base URL' },
          { type: 'url', message: '请输入有效的 URL' },
        ]}
      >
        <Input
          placeholder="https://api.openai.com/v1"
          onFocus={() => setEditingConnection(true)}
          onBlur={() => setEditingConnection(false)}
        />
      </Form.Item>
      <Form.Item
        name={['ai', 'apiKey']}
        label="LLM API Key"
        rules={[
          { required: true, whitespace: true, message: '请输入 LLM API Key' },
          {
            async validator(_, value: string = '') {
              // 保存也不能把之前查询或保存过的密钥提交给另一个服务。
              const draft = { baseUrl: form.getFieldValue(['ai', 'baseUrl']) ?? '', apiKey: value };
              if (needsReplacementKey(draft, savedConnection) ||
                  needsReplacementKey(draft, lastDiscovery.current)) {
                throw new Error('服务地址已更换，请填写新服务的 API Key');
              }
            },
          },
        ]}
      >
        <Input.Password
          autoComplete="new-password"
          placeholder="输入 API Key"
          onFocus={() => setEditingConnection(true)}
          onBlur={() => setEditingConnection(false)}
        />
      </Form.Item>
      <Form.Item
        className="settings-form-grid__wide"
        name={['ai', 'defaultModel']}
        label="默认模型"
        rules={[{ required: true, whitespace: true, max: 128, message: '请选择或填写有效的模型 ID' }]}
        extra={
          <>
            <span role="status">{status}</span>
            {canRetry && (
              <Button type="link" size="small" onClick={() => setRefreshCount((count) => count + 1)}>
                刷新模型
              </Button>
            )}
          </>
        }
      >
        {manualEntry ? (
          <Input maxLength={128} placeholder="输入模型 ID" />
        ) : (
          <Select
            showSearch
            loading={loading}
            options={models.map((model) => ({ value: model, label: model }))}
            placeholder="选择默认模型"
            notFoundContent={loading ? '正在获取模型列表…' : '暂无可选模型'}
          />
        )}
      </Form.Item>
    </div>
  );
}
