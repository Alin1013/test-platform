/** 批量字段编辑：只收集用户选中的公共字段，不加载或回写各用例的完整内容。 */
import { Alert, Form, Input, Modal, Radio, Select } from 'antd';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { usePlatformService } from '../../../services/PlatformServiceContext';
import type { BulkTestCaseChanges, TestCaseType, TestModule } from '../../../services/contracts';
import { moduleSelectOptions } from '../moduleOptions';

type EditableField = keyof Omit<BulkTestCaseChanges, 'status'>;
type BulkEditValues = BulkTestCaseChanges & { fields: EditableField[] };

const fieldLabels: Record<EditableField, string> = {
  moduleId: '所属模块',
  priority: '用例等级',
  requirementId: '需求 ID',
  iteration: '归属迭代',
  isSmoke: '是否冒烟',
  precondition: '前置条件',
  steps: '用例步骤',
  expectedResult: '预期结果',
};
const choicesRequired = new Set<EditableField>(['moduleId', 'priority', 'isSmoke']);
const functionalFields = new Set<EditableField>(['precondition', 'steps', 'expectedResult']);
const textRequired = new Set<EditableField>(['steps', 'expectedResult']);

interface BulkCaseEditModalProps {
  caseType: TestCaseType;
  count: number;
  limit: number;
  saving: boolean;
  onClose: () => void;
  onSubmit: (changes: BulkTestCaseChanges) => Promise<void>;
}

/** 对当前跨页选中的 count 条同类型用例统一赋值，保存失败时保留表单。 */
export function BulkCaseEditModal({
  caseType, count, limit, saving, onClose, onSubmit,
}: BulkCaseEditModalProps) {
  const service = usePlatformService();
  const [form] = Form.useForm<BulkEditValues>();
  const fields = Form.useWatch('fields', form) ?? [];
  const [modules, setModules] = useState<TestModule[]>([]);
  const [moduleError, setModuleError] = useState(false);

  useEffect(() => {
    let active = true;
    // 模块选项按当前用例类型加载，关闭弹窗后不再写入请求结果。
    void service.listTestModules(1, caseType)
      .then((items) => { if (active) setModules(items); })
      .catch(() => { if (active) setModuleError(true); });
    return () => { active = false; };
  }, [caseType, service]);

  const inputs: Record<EditableField, ReactNode> = {
    moduleId: (
      <Select
        showSearch={{ optionFilterProp: 'label' }}
        options={moduleSelectOptions(modules)}
        placeholder="请选择目标模块"
        notFoundContent={moduleError ? '模块加载失败，请重新打开弹窗' : undefined}
      />
    ),
    priority: <Select options={['高', '中', '低'].map((value) => ({ value, label: value }))} />,
    requirementId: <Input maxLength={128} />,
    iteration: <Input maxLength={128} />,
    isSmoke: <Radio.Group options={[{ value: true, label: '是' }, { value: false, label: '否' }]} />,
    precondition: <Input.TextArea rows={2} maxLength={10000} />,
    steps: <Input.TextArea rows={3} maxLength={10000} />,
    expectedResult: <Input.TextArea rows={2} maxLength={10000} />,
  };

  return (
    <Modal
      open
      title="批量修改字段"
      okText="保存修改"
      cancelText="取消"
      okButtonProps={{ disabled: !fields.length || count > limit || !count, loading: saving }}
      cancelButtonProps={{ disabled: saving }}
      closable={!saving}
      onOk={form.submit}
      onCancel={() => { if (!saving) onClose(); }}
    >
      <Alert
        type={count > limit ? 'warning' : 'info'}
        message={count > limit
          ? `已选择 ${count} 条，每次最多修改 ${limit} 条用例。`
          : `修改已选的 ${count} 条用例（含其他页）。未选字段保持原值；选中的可选文本留空会清空原值。`}
      />
      <Form<BulkEditValues>
        form={form}
        name="bulk-case-edit"
        layout="vertical"
        preserve={false}
        disabled={saving}
        onFinish={(values) => {
          if (!count || count > limit || saving) return;
          // 仅组装当前勾选字段；空文本可清除，false 保留为“非冒烟”。
          const changes = Object.fromEntries(values.fields.map(
            (field) => [field, values[field] ?? ''],
          )) as BulkTestCaseChanges;
          void onSubmit(changes);
        }}
      >
        <Form.Item name="fields" label="要修改的字段" rules={[{ required: true }]}>
          <Select
            mode="multiple"
            placeholder="请选择一个或多个字段"
            options={(Object.keys(fieldLabels) as EditableField[])
              .filter((field) => caseType === 'functional' || !functionalFields.has(field))
              .map((field) => ({ value: field, label: fieldLabels[field] }))}
          />
        </Form.Item>
        {fields.map((field) => (
          <Form.Item
            key={field}
            name={field}
            label={fieldLabels[field]}
            rules={choicesRequired.has(field)
              ? [{ required: true, message: `请选择${fieldLabels[field]}` }]
              : textRequired.has(field)
                ? [{ required: true, whitespace: true, message: `请输入${fieldLabels[field]}` }]
                : []}
          >
            {inputs[field]}
          </Form.Item>
        ))}
      </Form>
    </Modal>
  );
}
