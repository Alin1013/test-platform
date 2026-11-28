/**
 * 模块树面板：展示/筛选与管理目录，并支持拖拽与键盘调整宽度。
 */
import {
  CaretDownOutlined,
  CaretRightOutlined,
  EllipsisOutlined,
  MenuFoldOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { App, Button, Dropdown, Input, Modal, Select, Tooltip } from 'antd';
import type { MenuProps } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { usePlatformService } from '../../../services/PlatformServiceContext';
import type { TestCaseType, TestModule } from '../../../services/contracts';
import { visibleModuleTree } from '../moduleOptions';

interface ModuleNode {
  id: string;
  label: string;
  parentId?: string;
  children?: ModuleNode[];
}

interface ModuleTreePanelProps {
  selectedModule: string;
  width: number;
  hidden: boolean;
  caseType: TestCaseType;
  refreshToken?: number;
  onSelect: (moduleId: string) => void;
  onDeleted: (moduleIds: ReadonlySet<string>) => void;
  onWidthChange: (width: number) => void;
  onCollapse: () => void;
}

const MIN_PANEL_WIDTH = 220;
const MAX_PANEL_WIDTH = 420;
const KEYBOARD_RESIZE_STEP = 16;
const ROOT_DESTINATION = '';

function clampPanelWidth(width: number) {
  // 面板宽度限制在 MIN..MAX 之间。
  return Math.min(MAX_PANEL_WIDTH, Math.max(MIN_PANEL_WIDTH, width));
}

function FolderIcon() {
  /** 模块文件夹图标（纯装饰）。 */
  return <span className="module-panel__folder-icon" aria-hidden="true" />;
}

function toModuleNodes(modules: TestModule[]): ModuleNode[] {
  // 服务端模块树转为内部树节点，并过滤隐藏分组。
  return visibleModuleTree(modules).map((module) => ({
    id: module.id,
    label: module.name,
    parentId: module.parentId,
    children: toModuleNodes(module.children),
  }));
}

type DialogState =
  // 移动与命名分开，避免误把目标目录作为新名称提交。
  | { type: 'rename'; node: ModuleNode }
  | { type: 'add'; node: ModuleNode }
  | { type: 'addRoot' }
  | { type: 'move'; node: ModuleNode }
  | { type: 'delete'; node: ModuleNode }
  | null;

function updateNode(
  nodes: ModuleNode[],
  nodeId: string,
  update: (node: ModuleNode) => ModuleNode,
): ModuleNode[] {
  // 不可变地按 id 更新节点（递归查找）。
  return nodes.map((node) => {
    if (node.id === nodeId) return update(node);
    if (!node.children?.length) return node;
    return { ...node, children: updateNode(node.children, nodeId, update) };
  });
}

function removeNode(nodes: ModuleNode[], nodeId: string): ModuleNode[] {
  // 不可变地按 id 移除节点及其子树。
  return nodes
    .filter((node) => node.id !== nodeId)
    .map((node) => ({
      ...node,
      children: node.children?.length ? removeNode(node.children, nodeId) : node.children,
    }));
}

function findNode(nodes: ModuleNode[], nodeId: string): ModuleNode | undefined {
  // 移动和删除按 ID 找回当前子树，覆盖折叠的子目录。
  for (const node of nodes) {
    if (node.id === nodeId) return node;
    const child = findNode(node.children ?? [], nodeId);
    if (child) return child;
  }
  return undefined;
}

/** 收集删除范围，供目录展开状态与用例筛选共用。 */
function collectModuleIds(node: ModuleNode): string[] {
  return [node.id, ...(node.children ?? []).flatMap(collectModuleIds)];
}

/** 展平可移动到的层级路径，并保留展开目标位置所需的祖先 ID。 */
function moveTargets(nodes: ModuleNode[], sourceId: string, path: ModuleNode[] = []) {
  const targets: Array<{ value: string; label: string; expandIds: string[] }> = [];
  for (const node of nodes) {
    if (node.id === sourceId) continue;
    const nextPath = [...path, node];
    targets.push({
      value: node.id,
      label: nextPath.map((item) => item.label).join(' / '),
      expandIds: nextPath.map((item) => item.id),
    });
    targets.push(...moveTargets(node.children ?? [], sourceId, nextPath));
  }
  return targets;
}

export function ModuleTreePanel({
  selectedModule,
  width,
  hidden,
  caseType,
  refreshToken = 0,
  onSelect,
  onDeleted,
  onWidthChange,
  onCollapse,
}: ModuleTreePanelProps) {
  // resizeOrigin 记录拖拽起点，用于计算新的面板宽度。
  const service = usePlatformService();
  const { message } = App.useApp();
  const [moduleTree, setModuleTree] = useState<ModuleNode[]>([]);
  const [expandedNodeIds, setExpandedNodeIds] = useState<Set<string>>(() => new Set());
  const [dialog, setDialog] = useState<DialogState>(null);
  const [draftName, setDraftName] = useState('');
  const [destinationId, setDestinationId] = useState<string>();
  const [isMutating, setIsMutating] = useState(false);
  const resizeOrigin = useRef<{ pointerX: number; width: number } | null>(null);

  // 保留顶层选项与用户目录的区别，并隐藏当前父目录，避免提交无变化的移动。
  const destinationOptions = dialog?.type === 'move'
    ? [
        { value: ROOT_DESTINATION, label: '根目录（无上级）', expandIds: [] },
        ...moveTargets(moduleTree, dialog.node.id),
      ].filter((option) => option.value !== (dialog.node.parentId ?? ROOT_DESTINATION))
    : [];
  const destination = destinationOptions.find((option) => option.value === destinationId);

  const reloadModules = async () => {
    // 从服务端重新拉取当前用例类型的模块树（增删改成功后调用）。
    const modules = await service.listTestModules(1, caseType);
    setModuleTree(toModuleNodes(modules));
  };

  useEffect(() => {
    let active = true;
    void service.listTestModules(1, caseType)
      .then((modules) => {
        if (active) setModuleTree(toModuleNodes(modules));
      })
      .catch(() => {
        // 后台刷新失败时保留当前目录树，已成功的删除无需重新提交。
      });
    return () => {
      active = false;
    };
  }, [caseType, refreshToken, service]);

  useEffect(() => {
    // 监听全局指针事件实现拖拽调宽；卸载时清理监听。
    const handlePointerMove = (event: PointerEvent) => {
      if (!resizeOrigin.current) return;
      onWidthChange(
        clampPanelWidth(resizeOrigin.current.width + event.clientX - resizeOrigin.current.pointerX),
      );
    };
    const stopResizing = () => {
      resizeOrigin.current = null;
      document.body.classList.remove('is-resizing-module-panel');
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', stopResizing);
    window.addEventListener('pointercancel', stopResizing);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopResizing);
      window.removeEventListener('pointercancel', stopResizing);
      document.body.classList.remove('is-resizing-module-panel');
    };
  }, [onWidthChange]);

  const handleMenuClick = (node: ModuleNode, key: string) => {
    switch (key) {
      case 'add':
      case 'rename':
        setDraftName(key === 'rename' ? node.label : '');
        setDialog({ type: key, node });
        break;
      case 'move':
        setDestinationId(undefined);
        setDialog({ type: key, node });
        break;
      case 'delete':
        setDialog({ type: key, node });
        break;
    }
  };

  const menuFor = (node: ModuleNode): MenuProps => ({
    items: [
      { key: 'add', label: '新增子目录' },
      { key: 'rename', label: '重命名' },
      { key: 'move', label: '移动目录' },
      { type: 'divider' },
      { key: 'delete', label: '删除', danger: true },
    ],
    onClick: ({ key }) => handleMenuClick(node, key),
  });

  const submitName = async () => {
    // 新增/重命名：先乐观更新 UI，请求成功后刷新；失败则回滚并提示。
    const label = draftName.trim();
    if (!label || !dialog || dialog.type === 'delete' || dialog.type === 'move') return;

    const currentDialog = dialog;
    setIsMutating(true);
    if (currentDialog.type === 'addRoot') {
      setModuleTree((nodes) => [...nodes, { id: `pending-${Date.now()}`, label, children: [] }]);
    } else if (currentDialog.type === 'rename') {
      setModuleTree((nodes) => updateNode(nodes, currentDialog.node.id, (node) => ({ ...node, label })));
    } else {
      setModuleTree((nodes) =>
        updateNode(nodes, currentDialog.node.id, (node) => ({
          ...node,
          children: [...(node.children ?? []), { id: `pending-${Date.now()}`, label, children: [] }],
        })),
      );
      setExpandedNodeIds((currentIds) => new Set(currentIds).add(currentDialog.node.id));
    }
    try {
      if (currentDialog.type === 'addRoot') {
        await service.createTestModule({ name: label, projectId: 1, moduleType: caseType });
      } else if (currentDialog.type === 'rename') {
        await service.updateTestModule(currentDialog.node.id, { name: label });
      } else {
        await service.createTestModule({
          name: label,
          parentId: currentDialog.node.id,
          projectId: 1,
          moduleType: caseType,
        });
      }
      await reloadModules();
      setDialog(null);
    } catch (error) {
      await reloadModules().catch(() => undefined);
      void message.error(error instanceof Error ? error.message : '保存模块失败');
    } finally {
      setIsMutating(false);
    }
  };

  /** 只提交父目录变更，成功后展开目标路径并维持当前用例筛选。 */
  const submitMove = async () => {
    if (dialog?.type !== 'move' || !destination || isMutating) return;
    const sourceId = dialog.node.id;
    const parentId = destination.value || null;
    setIsMutating(true);
    try {
      const updated = await service.updateTestModule(sourceId, { parentId });
      // 成功响应只含单个目录，先保留本地子树，再用服务端树同步顺序和层级。
      setModuleTree((nodes) => {
        const source = findNode(nodes, sourceId);
        if (!source || (parentId && !findNode(nodes, parentId))) return nodes;
        const moved = { ...source, parentId: updated.parentId };
        const remaining = removeNode(nodes, sourceId);
        return parentId
          ? updateNode(remaining, parentId, (target) => ({
              ...target,
              children: [...(target.children ?? []), moved],
            }))
          : [...remaining, moved];
      });
      setExpandedNodeIds((current) => new Set([...current, ...destination.expandIds]));
      await reloadModules().catch(() => undefined);
      setDialog(null);
      void message.success('目录已移动');
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '移动目录失败');
    } finally {
      setIsMutating(false);
    }
  };

  const deleteNode = async () => {
    if (dialog?.type !== 'delete' || isMutating) return;
    const node = findNode(moduleTree, dialog.node.id) ?? dialog.node;
    const deletedIds = new Set(collectModuleIds(node));
    setIsMutating(true);
    try {
      await service.deleteTestModule(node.id, { deleteCases: true });
      // 等事务成功后再更新树和筛选，失败时用户可在同一位置重试。
      setModuleTree((nodes) => removeNode(nodes, node.id));
      setExpandedNodeIds((currentIds) => new Set([...currentIds].filter((id) => !deletedIds.has(id))));
      onDeleted(deletedIds);
      setDialog(null);
      void message.success('目录已删除');
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '删除目录失败');
    } finally {
      setIsMutating(false);
    }
  };

  const renderActions = (node: ModuleNode) => (
    <Dropdown trigger={['click']} menu={menuFor(node)} placement="bottomRight">
      <Button
        type="text"
        size="small"
        className="module-panel__actions"
        aria-label={`${node.label} 操作`}
        icon={<EllipsisOutlined />}
        onClick={(event) => event.stopPropagation()}
      />
    </Dropdown>
  );

  const renderNode = (node: ModuleNode, depth = 0) => {
    const hasChildren = Boolean(node.children?.length);
    const isExpanded = hasChildren && expandedNodeIds.has(node.id);

    return (
      <div key={node.id} className="module-panel__branch">
        <div className="module-panel__item-row" style={{ paddingInlineStart: depth * 18 }}>
          {hasChildren ? (
            <Button
              type="text"
              size="small"
              className="module-panel__tree-toggle"
              aria-label={`${isExpanded ? '折叠' : '展开'} ${node.label}`}
              icon={isExpanded ? <CaretDownOutlined /> : <CaretRightOutlined />}
              onClick={() => {
                setExpandedNodeIds((currentIds) => {
                  const nextIds = new Set(currentIds);
                  if (isExpanded) nextIds.delete(node.id);
                  else nextIds.add(node.id);
                  return nextIds;
                });
              }}
            />
          ) : (
            <span className="module-panel__tree-toggle-spacer" aria-hidden="true" />
          )}
          <button
            type="button"
            role="treeitem"
            aria-level={depth + 1}
            aria-expanded={hasChildren ? isExpanded : undefined}
            aria-selected={selectedModule === node.id}
            className={`module-panel__item${selectedModule === node.id ? ' is-selected' : ''}`}
            onClick={() => onSelect(node.id)}
          >
            <FolderIcon />
            <span className="module-panel__label">{node.label}</span>
          </button>
          {renderActions(node)}
        </div>
        {isExpanded ? (
          <div role="group">{node.children?.map((child) => renderNode(child, depth + 1))}</div>
        ) : null}
      </div>
    );
  };

  return (
    <aside className="module-panel" aria-label="模块树" hidden={hidden}>
      <div className="module-panel__title">
        <h2>模块</h2>
        <span className="module-panel__count">{moduleTree.length} 个根目录</span>
        <Tooltip title="新增根目录">
          <Button
            type="text"
            size="small"
            className="module-panel__root-action"
            aria-label="新增根目录"
            icon={<PlusOutlined />}
            onClick={() => {
              setDraftName('');
              setDialog({ type: 'addRoot' });
            }}
          />
        </Tooltip>
        <Tooltip title="隐藏模块栏">
          <Button
            type="text"
            size="small"
            className="module-panel__collapse"
            aria-label="隐藏模块栏"
            icon={<MenuFoldOutlined />}
            onClick={onCollapse}
          />
        </Tooltip>
      </div>
      <div role="tree" aria-label="用例模块">
        <button
          type="button"
          role="treeitem"
          aria-selected={selectedModule === 'all'}
          className={`module-panel__item module-panel__all-item${selectedModule === 'all' ? ' is-selected' : ''}`}
          onClick={() => onSelect('all')}
        >
          <FolderIcon />
          <span className="module-panel__label">全部模块</span>
        </button>
        {moduleTree.map((node) => renderNode(node))}
      </div>

      <div
        role="separator"
        aria-label="调整模块栏宽度"
        aria-orientation="vertical"
        aria-valuemin={MIN_PANEL_WIDTH}
        aria-valuemax={MAX_PANEL_WIDTH}
        aria-valuenow={width}
        className="module-panel__resize-handle"
        tabIndex={0}
        onPointerDown={(event) => {
          event.preventDefault();
          resizeOrigin.current = { pointerX: event.clientX, width };
          document.body.classList.add('is-resizing-module-panel');
        }}
        onKeyDown={(event) => {
          const nextWidth = {
            ArrowLeft: clampPanelWidth(width - KEYBOARD_RESIZE_STEP),
            ArrowRight: clampPanelWidth(width + KEYBOARD_RESIZE_STEP),
            Home: MIN_PANEL_WIDTH,
            End: MAX_PANEL_WIDTH,
          }[event.key];
          if (nextWidth === undefined) return;
          event.preventDefault();
          onWidthChange(nextWidth);
        }}
      />

      <Modal
        title={
          dialog?.type === 'rename'
            ? '重命名模块'
            : dialog?.type === 'add'
              ? '新增子目录'
              : dialog?.type === 'addRoot'
                ? '新增根目录'
                : undefined
        }
        open={dialog?.type === 'rename' || dialog?.type === 'add' || dialog?.type === 'addRoot'}
        destroyOnHidden
        okText="确定"
        cancelText="取消"
        onOk={submitName}
        onCancel={() => setDialog(null)}
        okButtonProps={{ 'aria-label': '确定', disabled: !draftName.trim(), loading: isMutating }}
        cancelButtonProps={{ 'aria-label': '取消' }}
      >
        <Input
          aria-label="目录名称"
          placeholder="请输入目录名称"
          value={draftName}
          onChange={(event) => setDraftName(event.target.value)}
          onPressEnter={submitName}
        />
      </Modal>

      <Modal
        title="移动目录"
        open={dialog?.type === 'move'}
        destroyOnHidden
        okText="移动"
        cancelText="取消"
        closable={!isMutating}
        onOk={submitMove}
        onCancel={() => { if (!isMutating) setDialog(null); }}
        okButtonProps={{ 'aria-label': '移动', disabled: !destination, loading: isMutating }}
        cancelButtonProps={{ 'aria-label': '取消', disabled: isMutating }}
      >
        <p>将「{dialog?.type === 'move' ? dialog.node.label : ''}」及其子目录、用例移至：</p>
        <Select
          aria-label="目标目录"
          placeholder="请选择目标目录"
          style={{ width: '100%' }}
          value={destinationId}
          options={destinationOptions}
          notFoundContent={destinationOptions.length ? '没有匹配的目录' : '没有可移动到的目录'}
          showSearch={{ optionFilterProp: 'label' }}
          disabled={isMutating}
          onChange={setDestinationId}
        />
      </Modal>

      <Modal
        title="删除目录"
        open={dialog?.type === 'delete'}
        destroyOnHidden
        okText="删除"
        cancelText="取消"
        closable={!isMutating}
        okButtonProps={{ 'aria-label': '删除', danger: true, loading: isMutating }}
        cancelButtonProps={{ 'aria-label': '取消', disabled: isMutating }}
        onOk={deleteNode}
        onCancel={() => { if (!isMutating) setDialog(null); }}
      >
        「{dialog?.type === 'delete' ? dialog.node.label : ''}」、其所有子目录和这些目录中的测试用例将被永久删除。确定继续吗？
      </Modal>
    </aside>
  );
}
