/**
 * 内存 Mock 平台服务：实现 PlatformService 契约，用于测试与离线演示，数据不持久化。
 */
import {
  initialRoles,
  initialSystemSettings,
  initialTestCases,
  initialTestModules,
  initialUsers,
} from '../mocks/fixtures';
import { MAX_BULK_TEST_CASE_COUNT } from './contracts';
import type {
  AnomalyAnalysisInput,
  AnomalyAnalysisResult,
  AnomalyFileAnalysisInput,
  AnomalyFilesAnalysisInput,
  AnomalyHistoryResult,
  ApiExecutionInput,
  ApiExecutionReport,
  ApiDebugInput,
  CreateTestCaseInput,
  CreateTestModuleInput,
  CreateRoleInput,
  CreateUserInput,
  PermissionRole,
  SystemSettings,
  PlatformService,
  TestCaseQuery,
  TestCaseImportResult,
  TestCaseRecord,
  TestCaseType,
  TestModule,
  UpdateTestModuleInput,
  UpdateRoleInput,
  UpdateUserRoleInput,
  UpdateTestCaseInput,
  UiExecutionCase,
  UiExecutionInput,
  UiExecutionResult,
  UiDebugInput,
  UserRecord,
  XMindCaseUpdateInput,
  XMindConfirmInput,
  XMindConfirmResult,
  XMindGeneratedCase,
  XMindGenerationResult,
  XMindTaskDetail,
  XMindTaskRecord,
  XMindTaskStatus,
  PaginatedResult,
} from './contracts';
import { getCurrentUserId } from './authSession';

interface MockServiceOptions {
  delay?: number;
}

interface MockPersonnelSnapshot {
  /** 只持久化人员域，避免 Mock 服务把执行中的临时数据写入浏览器。 */
  users: UserRecord[];
  roles: PermissionRole[];
  userSequence: number;
}

const MOCK_PERSONNEL_STORAGE_KEY = 'test-platform.mock.personnel.v1';

const copy = <T,>(value: T): T => {
  // 深拷贝隔离，避免调用方直接改写内部状态。
  if (value === undefined) return value;
  return JSON.parse(JSON.stringify(value)) as T;
};

function findModuleById(modules: TestModule[], moduleId: string): TestModule | undefined {
  // 递归查找模块节点。
  for (const module of modules) {
    if (module.id === moduleId) return module;
    const child = findModuleById(module.children, moduleId);
    if (child) return child;
  }
  return undefined;
}

function updateModuleChildren(
  modules: TestModule[],
  moduleId: string,
  update: (children: TestModule[]) => TestModule[],
): TestModule[] {
  // 不可变更新指定模块的子列表。
  return modules.map((module) => {
    if (module.id === moduleId) {
      return { ...module, children: update(module.children) };
    }
    if (!module.children.length) return module;
    return {
      ...module,
      children: updateModuleChildren(module.children, moduleId, update),
    };
  });
}

function updateModule(
  modules: TestModule[],
  moduleId: string,
  update: (module: TestModule) => TestModule,
): TestModule[] {
  // 不可变替换指定模块节点。
  return modules.map((module) => {
    if (module.id === moduleId) return update(module);
    if (!module.children.length) return module;
    return { ...module, children: updateModule(module.children, moduleId, update) };
  });
}

function removeModule(modules: TestModule[], moduleId: string): TestModule[] {
  // 不可变删除模块及其子树。
  return modules
    .filter((module) => module.id !== moduleId)
    .map((module) => ({
      ...module,
      children: removeModule(module.children, moduleId),
    }));
}

function flattenModuleIds(module: TestModule): string[] {
  // 收集模块自身与全部子孙 id。
  return [module.id, ...module.children.flatMap(flattenModuleIds)];
}

function flattenModules(modules: TestModule[]): TestModule[] {
  return modules.flatMap((module) => [module, ...flattenModules(module.children)]);
}

function addModuleName(testCase: TestCaseRecord, modules: TestModule[]): TestCaseRecord {
  // 按模块 id 补充模块名称，供列表展示。
  return {
    ...testCase,
    moduleName: findModuleById(modules, testCase.moduleId)?.name ?? testCase.moduleName,
  };
}

export function createMockPlatformService({ delay = 120 }: MockServiceOptions = {}): PlatformService {
  // 模块级内存状态：用例/模块/用户/角色/设置与执行记录，随实例生命周期存在。
  let testCases = copy(initialTestCases);
  let modules = copy(initialTestModules);
  let users = copy(initialUsers);
  let roles = copy(initialRoles);
  let caseSequence = 260000;
  let storageIdSequence = Math.max(...testCases.map((testCase) => testCase.storageId)) + 1;
  let userSequence = 2000;
  let systemSettings = copy(initialSystemSettings);
  let executionSequence = 1;
  let xmindTaskSequence = 1;
  let xmindTasks: XMindTaskDetail[] = [];
  let anomalySequence = 1;
  let anomalyHistory: AnomalyAnalysisResult[] = [];
  const uiExecutions = new Map<string, UiExecutionResult>();
  const apiExecutions = new Map<string, ApiExecutionReport>();

  // Mock 模式没有后端数据库，因此把人员域快照写入浏览器存储，刷新后仍能恢复。
  try {
    const rawSnapshot = window.localStorage.getItem(MOCK_PERSONNEL_STORAGE_KEY);
    if (rawSnapshot) {
      const snapshot = JSON.parse(rawSnapshot) as Partial<MockPersonnelSnapshot>;
      if (Array.isArray(snapshot.users) && Array.isArray(snapshot.roles)) {
        users = copy(snapshot.users);
        roles = copy(snapshot.roles);
        userSequence =
          typeof snapshot.userSequence === 'number' && Number.isFinite(snapshot.userSequence)
            ? snapshot.userSequence
            : userSequence;
      }
    }
  } catch {
    // 隐私模式或禁用存储时继续使用内存态，不能阻断人员页面正常工作。
  }

  const persistPersonnel = () => {
    // 单独保存用户和角色，权限矩阵与添加用户流程共享同一份持久化快照。
    try {
      const snapshot: MockPersonnelSnapshot = { users, roles, userSequence };
      window.localStorage.setItem(MOCK_PERSONNEL_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // 存储配额不足或不可用时保留内存态；调用方仍可继续操作当前会话。
    }
  };

  const respond = async <T,>(value: T): Promise<T> => {
    // 模拟网络延迟并返回深拷贝，行为上接近真实 API。
    if (delay > 0) {
      await new Promise((resolve) => window.setTimeout(resolve, delay));
    }
    return copy(value);
  };

  const typeAliases: Record<string, TestCaseRecord['type']> = {
    // 导入时的类型中文别名映射。
    功能用例: 'functional',
    功能测试: 'functional',
    功能测试用例: 'functional',
    接口用例: 'api',
    接口测试: 'api',
    接口测试用例: 'api',
    UI自动化: 'ui',
    UI测试: 'ui',
    UI测试用例: 'ui',
  };
  const priorityAliases: Record<string, TestCaseRecord['priority']> = {
    高: '高',
    最高: '高',
    P0: '高',
    中: '中',
    P1: '中',
    低: '低',
    P2: '低',
    很低: '低',
    极低: '低',
    最低: '低',
    P3: '低',
  };
  const statusAliases: Record<string, TestCaseRecord['status']> = {
    正常: '正常',
    启用: '正常',
    维护中: '正常',
    已通过: '正常',
    草稿: '正常',
    失败: '正常',
    已失败: '正常',
    停用: '正常',
    禁用: '正常',
    已停用: '正常',
  };
  const normalizeValue = <T extends string>(value: string, aliases: Record<string, T>) =>
    // 未知值原样返回，仅命中别名时归一化。
    (aliases[value] ?? value) as T;

  return {
    async getDashboard() {
      const counts = {
        functional: testCases.filter((testCase) => testCase.type === 'functional').length,
        api: testCases.filter((testCase) => testCase.type === 'api').length,
        ui: testCases.filter((testCase) => testCase.type === 'ui').length,
      };
      return respond({
        counts,
        total: counts.functional + counts.api + counts.ui,
        recentCases: testCases.slice(0, 6).map((testCase) => addModuleName(testCase, modules)),
      });
    },

    async listTestModules(projectId?: number, moduleType?: TestCaseType) {
      return respond(
        modules.filter(
          (module) =>
            (projectId === undefined || module.projectId === projectId) &&
            (moduleType === undefined || module.moduleType === moduleType),
        ),
      );
    },

    async createTestModule(input: CreateTestModuleInput) {
      const projectId = input.projectId ?? 1;
      const moduleType = input.moduleType ?? 'functional';
      const name = input.name.trim();
      if (!name) throw new Error('模块名称不能为空');
      const findModule = (nodes: typeof modules): TestModule | undefined => {
        for (const module of nodes) {
          if (
            module.projectId === projectId &&
            module.moduleType === moduleType &&
            module.parentId === input.parentId &&
            module.name.toLocaleLowerCase() === name.toLocaleLowerCase()
          ) {
            return module;
          }
          const child = findModule(module.children);
          if (child) return child;
        }
        return undefined;
      };
      const existing = findModule(modules);
      if (existing) return respond(existing);

      if (input.parentId && !findModuleById(modules, input.parentId)) {
        throw new Error('父模块不存在');
      }
      const created: TestModule = {
        id: `module-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name,
        projectId,
        moduleType,
        ...(input.parentId ? { parentId: input.parentId } : {}),
        children: [],
      };
      if (input.parentId) {
        modules = updateModuleChildren(modules, input.parentId, (children) => [
          ...children,
          created,
        ]);
      } else {
        modules = [...modules, created];
      }
      return respond(created);
    },

    async updateTestModule(moduleId: string, input: UpdateTestModuleInput) {
      if (input.name === undefined && input.parentId === undefined) {
        throw new Error('没有要修改的目录字段');
      }
      const existing = findModuleById(modules, moduleId);
      if (!existing) throw new Error('模块不存在');
      const name = input.name === undefined ? existing.name : input.name.trim();
      if (!name) throw new Error('模块名称不能为空');
      const parentId = input.parentId === undefined ? existing.parentId : input.parentId ?? undefined;
      if (parentId && input.parentId !== undefined) {
        const target = findModuleById(modules, parentId);
        if (!target || target.projectId !== existing.projectId || target.moduleType !== existing.moduleType) {
          throw new Error('目标目录不存在或不在当前项目和用例类型下');
        }
        if (findModuleById([existing], parentId)) throw new Error('不能移动到目录自身或其子目录');
      }
      const siblings = flattenModules(modules)
        .filter((module) => module.parentId === parentId && module.id !== moduleId &&
          module.projectId === existing.projectId && module.moduleType === existing.moduleType);
      if (siblings.some((module) => module.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
        throw new Error('同级模块名称已存在');
      }
      const updated = { ...existing, name, parentId };
      if (parentId === existing.parentId) {
        modules = updateModule(modules, moduleId, () => updated);
      } else {
        // 换父级时重新挂载同一子树，子目录和用例的模块 ID 保持不变。
        const remaining = removeModule(modules, moduleId);
        modules = parentId
          ? updateModuleChildren(remaining, parentId, (children) => [...children, updated])
          : [...remaining, updated];
      }
      return respond(updated);
    },

    async deleteTestModule(moduleId, options) {
      const existing = findModuleById(modules, moduleId);
      if (!existing) throw new Error('模块不存在');
      const moduleIds = new Set(flattenModuleIds(existing));
      if (options?.deleteCases) {
        const deletedCaseIds = new Set(
          testCases.filter((testCase) => moduleIds.has(testCase.moduleId)).map((testCase) => testCase.storageId),
        );
        testCases = testCases
          .filter((testCase) => !deletedCaseIds.has(testCase.storageId))
          .map((testCase) => {
            const { uiDetails } = testCase;
            if (uiDetails?.dependencyCaseId === undefined || !deletedCaseIds.has(uiDetails.dependencyCaseId)) {
              return testCase;
            }
            // 与数据库外键行为一致，保留其他目录的用例并清除指向已删用例的依赖。
            return { ...testCase, uiDetails: { ...uiDetails, dependencyCaseId: undefined } };
          });
      } else if (testCases.some((testCase) => moduleIds.has(testCase.moduleId))) {
        throw new Error('包含测试用例的模块不能删除');
      }
      modules = removeModule(modules, moduleId);
      await respond(undefined);
    },

    async getTestCaseFilterOptions(type?: TestCaseType) {
      const matchingCases = testCases.filter((testCase) => !type || testCase.type === type);
      const uniqueValues = (values: Array<string | undefined>) =>
        Array.from(new Set(values.filter((value): value is string => Boolean(value))))
          .sort((left, right) => left.localeCompare(right, 'zh-CN'));
      return respond({
        iterations: uniqueValues(matchingCases.map((testCase) => testCase.iteration)),
        // 创建人选项保持与真实接口一致，按名称找到对应用户 id。
        creators: uniqueValues(matchingCases.map((testCase) => testCase.creator)).map((name) => ({
          id: Number(users.find((user) => user.name === name)?.id ?? 0),
          name,
        })).filter((creator) => creator.id > 0),
      });
    },

    async listTestCases(query: TestCaseQuery = {}) {
      const keyword = query.keyword?.trim().toLowerCase();
      const rows = testCases.filter((testCase) => {
        const matchesKeyword =
          !keyword ||
          testCase.name.toLowerCase().includes(keyword) ||
          testCase.id.toLowerCase().includes(keyword) ||
          testCase.endpoint?.toLowerCase().includes(keyword);

        return (
          matchesKeyword &&
          (!query.type || testCase.type === query.type) &&
          (!query.moduleId || testCase.moduleId === query.moduleId) &&
          (!query.priority || testCase.priority === query.priority) &&
          (!query.status || testCase.status === query.status) &&
          (!query.creatorId || Number(users.find((user) => user.name === testCase.creator)?.id) === query.creatorId) &&
          (!query.iteration || testCase.iteration === query.iteration) &&
          (query.isSmoke === undefined || testCase.isSmoke === query.isSmoke)
        );
      });
      return respond(rows.map((testCase) => addModuleName(testCase, modules)));
    },

    async listTestCasesPage(query: TestCaseQuery = {}, page = 1, pageSize = 20): Promise<PaginatedResult<TestCaseRecord>> {
      const rows = await this.listTestCases(query);
      const start = (page - 1) * pageSize;
      return respond({
        items: rows.slice(start, start + pageSize),
        page,
        pageSize,
        total: rows.length,
      });
    },

    async createTestCase(input: CreateTestCaseInput) {
      const authorId = getCurrentUserId() ?? input.authorId ?? 1;
      const author = users.find((item, index) => {
        const numericId = Number.isFinite(Number(item.id)) ? Number(item.id) : index + 1;
        return numericId === authorId;
      });
      const created: TestCaseRecord = {
        ...input,
        storageId: storageIdSequence++,
        id: `${input.type.toUpperCase()}-${caseSequence++}`,
        creator: author?.name ?? '江珊',
        maintainer: author?.name ?? '江珊',
        updatedAt: '刚刚',
      };
      testCases = [created, ...testCases];
      return respond(addModuleName(created, modules));
    },

    async updateTestCase(storageId: number, input: UpdateTestCaseInput) {
      const existing = testCases.find((testCase) => testCase.storageId === storageId);
      if (!existing) throw new Error('测试用例不存在');

      const { endpoint, method, expectedStatus, ...commonInput } = input;
      const updated: TestCaseRecord = {
        ...existing,
        ...commonInput,
        ...(endpoint === undefined ? {} : { endpoint }),
        ...(method === undefined ? {} : { method }),
        ...(expectedStatus === undefined ? {} : { expectedStatus }),
        updatedAt: '刚刚',
      };
      testCases = testCases.map((testCase) => (testCase.storageId === storageId ? updated : testCase));
      return respond(addModuleName(updated, modules));
    },

    async bulkUpdateTestCases({ caseCodes, caseType, changes }) {
      const codes = new Set(caseCodes);
      const selected = testCases.filter((item) => codes.has(item.id) && item.type === caseType);
      const updates = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
      if (!codes.size || caseCodes.length > MAX_BULK_TEST_CASE_COUNT || !Object.keys(updates).length) {
        throw new Error(`请选择 1 至 ${MAX_BULK_TEST_CASE_COUNT} 条用例并填写要修改的字段`);
      }
      if (selected.length !== codes.size) throw new Error('部分用例已不存在或类型不匹配');
      const functionalFields = [changes.precondition, changes.steps, changes.expectedResult];
      if (caseType !== 'functional' && functionalFields.some((value) => value !== undefined)) {
        throw new Error('前置条件、用例步骤和预期结果只支持功能用例');
      }
      if ([changes.steps, changes.expectedResult].some((value) => value !== undefined && !value.trim())) {
        throw new Error('用例步骤和预期结果不能为空');
      }
      if (changes.moduleId !== undefined) {
        const target = findModuleById(modules, changes.moduleId);
        if (!target || target.moduleType !== caseType || selected.some(
          (item) => findModuleById(modules, item.moduleId)?.projectId !== target.projectId,
        )) throw new Error('请选择同项目、同用例类型下的目标模块');
      }
      // 确认整批可更新后一次替换内存数据，未选字段不参与合并。
      testCases = testCases.map((item) => codes.has(item.id)
        ? { ...item, ...updates, updatedAt: '刚刚' }
        : item);
      return respond(codes.size);
    },

    async deleteTestCase(storageId: number) {
      if (!testCases.some((testCase) => testCase.storageId === storageId)) {
        throw new Error('测试用例不存在');
      }
      testCases = testCases.filter((testCase) => testCase.storageId !== storageId);
      await respond(undefined);
    },

    async importTestCases(file: File, moduleId?: string) {
      const { read, utils } = await import('xlsx');
      const extension = file.name.toLowerCase().split('.').pop();
      const workbook = extension === 'csv'
        ? read(await file.text(), { type: 'string' })
        : read(await file.arrayBuffer(), { type: 'array' });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const values = utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: '' });
      const expectedHeaders = [
        '用例目录', '用例名称', '需求ID', '前置条件', '用例步骤', '预期结果',
        '用例类型', '用例状态', '用例等级', '创建人', '归属迭代', '是否冒烟',
      ];
      const headers = values[0]?.map((value) => String(value).trim()) ?? [];
      if (headers.length !== expectedHeaders.length || headers.some((value, index) => value !== expectedHeaders[index])) {
        throw new Error('功能用例导入表头不一致，请使用标准模板');
      }
      const moduleIds: Record<string, string> = {
        鉴权: 'auth',
        支付: 'payments',
        用户资料: 'profile',
      };
      const dataRows = values.slice(1).filter((row) => row.some((value) => String(value).trim()));
      if (!dataRows.length) throw new Error('导入文件没有数据行');
      const created = dataRows.map((row) => {
        const moduleValue = String(row[0] ?? '').trim();
        const typeValue = normalizeValue(String(row[6] ?? '').trim(), typeAliases);
        if (typeValue !== 'functional') {
          throw new Error(`仅支持导入功能用例：${String(row[1] ?? '')}`);
        }
        const record: TestCaseRecord = {
          storageId: storageIdSequence++,
          id: `FUN-${caseSequence++}`,
          type: 'functional',
          moduleId: moduleId ?? moduleIds[moduleValue] ?? moduleValue,
          name: String(row[1] ?? '').trim(),
          requirementId: String(row[2] ?? '').trim() || undefined,
          precondition: String(row[3] ?? '').trim(),
          steps: String(row[4] ?? '').trim(),
          expectedResult: String(row[5] ?? '').trim(),
          status: '正常',
          priority: normalizeValue(String(row[8] ?? '').trim() || '中', priorityAliases),
          creator: String(row[9] ?? '').trim() || '江珊',
          maintainer: String(row[9] ?? '').trim() || '江珊',
          iteration: String(row[10] ?? '').trim(),
          isSmoke: ['是', 'true', '1', 'yes'].includes(String(row[11] ?? '').trim().toLowerCase()),
          updatedAt: '刚刚',
        };
        return record;
      });
      testCases = [...created, ...testCases];
      return respond({ importedCount: created.length, codes: created.map((item) => item.id) });
    },

    async exportTestCases(query: TestCaseQuery = {}) {
      // Mock 导出与真实后端保持一致：使用功能导入模板，缺失字段写空单元格。
      const rows = await this.listTestCases(query);
      const headers = [
        '用例目录', '用例名称', '需求ID', '前置条件', '用例步骤', '预期结果',
        '用例类型', '用例状态', '用例等级', '创建人', '归属迭代', '是否冒烟',
      ];
      const values = rows.map((testCase) => [
        testCase.moduleName ?? '',
        testCase.name ?? '',
        testCase.requirementId ?? '',
        testCase.precondition ?? '',
        testCase.steps ?? '',
        testCase.expectedResult ?? '',
        testCase.type === 'functional' ? '功能用例' : '',
        testCase.status ?? '',
        testCase.priority ?? '',
        testCase.creator ?? '',
        testCase.iteration ?? '',
        testCase.isSmoke === undefined ? '' : testCase.isSmoke ? '是' : '否',
      ]);
      const { utils, write } = await import('xlsx');
      const workbook = utils.book_new();
      utils.book_append_sheet(workbook, utils.aoa_to_sheet([headers, ...values]), '功能用例');
      const output = write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
      return new Blob([output], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    },

    async listUsers() {
      return respond(users);
    },

    async addUser(input: CreateUserInput) {
      const created: UserRecord = {
        id: `USR-${userSequence++}`,
        name: input.name,
        email: input.email,
        department: input.department,
        role: input.role,
        enabled: true,
      };
      users = [created, ...users];
      persistPersonnel();
      return respond(created);
    },

    async updateUserRole(id: string, input: UpdateUserRoleInput) {
      // Mock 同样要求目标角色存在，避免用户出现无法在角色配置中解释的归属。
      const role = roles.find((candidate) => candidate.name === input.role);
      if (!role) throw new Error('角色不存在');
      const existing = users.find((user) => user.id === id);
      if (!existing) throw new Error('用户不存在');
      const updated = { ...existing, role: role.name };
      users = users.map((user) => (user.id === id ? updated : user));
      persistPersonnel();
      return respond(updated);
    },

    async setUserEnabled(id: string, enabled: boolean) {
      users = users.map((user) => (user.id === id ? { ...user, enabled } : user));
      persistPersonnel();
      await respond(undefined);
    },

    async deleteUser(id: string) {
      const existing = users.find((user) => user.id === id);
      if (!existing) throw new Error('用户不存在');
      if (existing.enabled) throw new Error('请先停用账号');
      users = users.filter((user) => user.id !== id);
      persistPersonnel();
      await respond(undefined);
    },

    async listRoles() {
      return respond(roles);
    },

    async createRole(input: CreateRoleInput) {
      // Mock 与真实接口保持相同的唯一性约束，便于离线演示覆盖冲突场景。
      const name = input.name.trim();
      if (!name) throw new Error('角色名称不能为空');
      if (roles.some((role) => role.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
        throw new Error('角色名称已存在');
      }
      const created: PermissionRole = {
        id: `role-${Date.now()}`,
        name,
        permissions: {
          caseView: false,
          caseEdit: false,
          xmindConvert: false,
          personnelManage: false,
          systemSettings: false,
        },
      };
      roles = [...roles, created];
      persistPersonnel();
      return respond(created);
    },

    async updateRole(id: string, input: UpdateRoleInput) {
      // 只替换名称，保留当前权限位与用户角色关联。
      const name = input.name.trim();
      if (!name) throw new Error('角色名称不能为空');
      const existing = roles.find((role) => role.id === id);
      if (!existing) throw new Error('角色不存在');
      if (
        roles.some(
          (role) => role.id !== id && role.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
        )
      ) {
        throw new Error('角色名称已存在');
      }
      const updated = { ...existing, name };
      roles = roles.map((role) => (role.id === id ? updated : role));
      // Mock 用户以角色名称保存归属，重命名时同步迁移，模拟后端外键关联的展示结果。
      users = users.map((user) => (user.role === existing.name ? { ...user, role: name } : user));
      persistPersonnel();
      return respond(updated);
    },

    async updateRolePermissions(id, permissions) {
      const existing = roles.find((role) => role.id === id);
      if (!existing) throw new Error('角色不存在');

      const updated = { ...existing, permissions: copy(permissions) };
      roles = roles.map((role) => (role.id === id ? updated : role));
      persistPersonnel();
      return respond(updated);
    },

    async getSystemSettings() {
      return respond(systemSettings);
    },

    async updateSystemSettings(settings) {
      systemSettings = copy(settings);
      return respond(systemSettings);
    },

    async listAiModels() {
      // 演示模式不访问第三方，仅用已配置的模型模拟目录。
      return respond({ models: [systemSettings.ai.defaultModel] });
    },

    async testWebhookConnection({ webhookUrl }) {
      return respond({
        success: true,
        message: `已成功连接 ${new URL(webhookUrl).host}`,
      });
    },

    async startUiExecution(input: UiExecutionInput) {
      const executionId = `ui_exec_demo_${String(executionSequence++).padStart(3, '0')}`;
      const selectedCases = input.suiteIds.map((suiteId) => {
        const testCase = testCases.find((item) => item.storageId === suiteId && item.type === 'ui');
        if (!testCase) throw new Error('UI 自动化用例不存在');
        return testCase;
      });
      uiExecutions.set(executionId, {
        executionId,
        status: 'RUNNING',
        summary: {
          total: selectedCases.length,
          passed: 0,
          failed: 0,
          running: 0,
          pending: selectedCases.length,
          durationMs: 0,
        },
        cases: selectedCases.map((testCase) => ({
          caseId: testCase.storageId!,
          caseName: testCase.name,
          browser: input.browser,
          status: 'PENDING',
          durationMs: 0,
          steps: [],
          logs: ['测试用例已加入执行队列'],
          screenshotUrl: null,
          videoUrl: null,
          traceUrl: null,
        })),
      });
      return respond({ executionId, status: 'RUNNING' as const, startTime: new Date().toISOString() });
    },

    async getLatestUiExecutionCases() {
      // Map 按创建顺序保存执行，倒序合并后每个用例只保留最近一次结果。
      const latestByCase = new Map<number, UiExecutionCase>();
      [...uiExecutions.values()].reverse().forEach((execution) => {
        execution.cases.forEach((result) => {
          if (!latestByCase.has(result.caseId)) latestByCase.set(result.caseId, result);
        });
      });
      return respond([...latestByCase.values()]);
    },

    async getUiExecution(executionId: string) {
      const execution = uiExecutions.get(executionId);
      if (!execution) throw new Error('执行任务不存在');
      return respond(execution);
    },

    async stopUiExecution(executionId: string) {
      const execution = uiExecutions.get(executionId);
      if (!execution) throw new Error('执行任务不存在');
      execution.status = 'CANCELLED';
      execution.cases = execution.cases.map((item) =>
        item.status === 'PENDING' || item.status === 'RUNNING'
          ? { ...item, status: 'SKIPPED' }
          : item,
      );
      execution.summary.pending = 0;
      await respond(undefined);
    },

    async startApiExecution(input: ApiExecutionInput) {
      const executionId = `api_exec_demo_${String(executionSequence++).padStart(3, '0')}`;
      const selectedCases = input.suiteIds.map((suiteId) => {
        const testCase = testCases.find((item) => item.storageId === suiteId && item.type === 'api');
        if (!testCase) throw new Error('接口自动化用例不存在');
        return testCase;
      });
      apiExecutions.set(executionId, {
        executionId,
        status: 'RUNNING',
        summary: {
          totalApi: selectedCases.length,
          passedApi: 0,
          failedApi: 0,
          pendingApi: selectedCases.length,
          avgResponseTimeMs: 0,
        },
        results: selectedCases.map((testCase) => ({
          apiId: testCase.storageId!,
          name: testCase.name,
          method: testCase.method ?? 'GET',
          url: testCase.endpoint ?? '',
          responseCode: null,
          responseTimeMs: 0,
          status: 'PENDING',
          requestData: { headers: input.globalHeaders, body: null },
          responseData: null,
          assertions: [],
        })),
      });
      return respond({ executionId, status: 'RUNNING' as const });
    },

    async getApiExecutionReport(executionId: string) {
      const execution = apiExecutions.get(executionId);
      if (!execution) throw new Error('执行任务不存在');
      return respond(execution);
    },

    async stopApiExecution(executionId: string) {
      const execution = apiExecutions.get(executionId);
      if (!execution) throw new Error('执行任务不存在');
      execution.status = 'CANCELLED';
      execution.results = execution.results.map((item) =>
        item.status === 'PENDING' || item.status === 'RUNNING'
          ? { ...item, status: 'SKIPPED' }
          : item,
      );
      execution.summary.pendingApi = 0;
      await respond(undefined);
    },

    async generateXMind(file: File, uploaderId = 1): Promise<XMindGenerationResult> {
      // 为每条用例补充稳定标识与初始审核状态，便于审核界面定位与流转（与真实后端一致）。
      const cases: XMindGeneratedCase[] = Array.from({ length: 6 }, (_, index) => ({
        tempId: `case-${xmindTaskSequence}-${index}`,
        reviewStatus: 'pending',
        reviewNote: '',
        用例目录: '核心模块/鉴权',
        用例名称: index % 2 === 0 ? `登录正向场景 ${index + 1}` : `登录异常场景 ${index + 1}`,
        需求ID: '',
        前置条件: '测试账号已准备',
        用例类型: '功能测试',
        用例状态: '正常',
        用例等级: index === 0 ? '中' : '低',
        创建人: users.find((user) => Number(user.id) === uploaderId)?.name ?? '江珊',
        归属迭代: '',
        用例步骤: `1. 执行登录场景 ${index + 1}`,
        预期结果: `1. 系统正确处理登录场景 ${index + 1}`,
      }));
      const task: XMindTaskDetail = {
        id: xmindTaskSequence++,
        fileName: file.name,
        fileUrl: '/uploads/mock.xmind',
        uploaderId,
        uploaderName: users.find((user) => Number(user.id) === uploaderId)?.name ?? '江珊',
        status: 'PENDING',
        parsedCasesCount: 0,
        attempts: 0,
        availableAt: new Date().toISOString(),
        lockedAt: null,
        lastError: null,
        // Mock 任务也保留阶段日志，保证离线演示与真实接口的失败弹窗语义一致。
        generationLog: `[${new Date().toISOString()}] INFO 任务创建：${file.name}`,
        createdAt: new Date().toISOString(),
        tree: [
          {
            title: '登录',
            children: [
              { title: '成功登录', children: [] },
              { title: '登录失败', children: [] },
            ],
          },
        ],
        cases: [],
        moduleMapping: {},
      };
      task.cases = cases;
      xmindTasks = [task, ...xmindTasks];
      return respond({ ...task, cases: [], parsedCasesCount: 0 });
    },

    async listXMindTasks(page = 1, pageSize = 20, status?: XMindTaskStatus) {
      const matching = xmindTasks.filter((task) => !status || task.status === status);
      const start = (page - 1) * pageSize;
      return respond({
        items: matching.slice(start, start + pageSize).map(({ tree, cases, moduleMapping, ...record }) => record),
        page,
        pageSize,
        total: matching.length,
      });
    },

    async getXMindTask(taskId: number) {
      const task = xmindTasks.find((item) => item.id === taskId);
      if (!task) throw new Error('XMind 生成任务不存在');
      if (task.status === 'PENDING' || task.status === 'RUNNING') {
        task.status = 'WAITING_REVIEW';
        task.attempts = Math.max(1, task.attempts);
        task.parsedCasesCount = task.cases.length;
        task.generationLog = `${task.generationLog ?? ''}\n[${new Date().toISOString()}] INFO 模拟生成完成：共得到 ${task.cases.length} 条用例`;
      }
      return respond(task);
    },

    async retryXMindTask(taskId: number) {
      const task = xmindTasks.find((item) => item.id === taskId);
      if (!task) throw new Error('XMind 生成任务不存在');
      if (task.status !== 'FAILED') throw new Error('只有失败的 XMind 任务可以重试');
      task.status = 'PENDING';
      task.lastError = null;
      task.generationLog = `${task.generationLog ?? ''}\n[${new Date().toISOString()}] INFO 任务重试入队`;
      task.parsedCasesCount = 0;
      return respond(task);
    },

    async confirmXMind(input: XMindConfirmInput): Promise<XMindConfirmResult> {
      const resolvedCases = input.cases.map((item) => {
        const moduleId = input.moduleMapping[item.用例目录];
        if (!moduleId || !findModuleById(modules, moduleId)) {
          throw new Error(`模块映射不存在：${item.用例目录}`);
        }
        return { item, moduleId };
      });
      const author = users.find((user) => Number(user.id) === input.uploaderId);
      const createdCases = resolvedCases.map(({ item, moduleId }, index) => {
        const created: TestCaseRecord = {
          storageId: storageIdSequence + index,
          id: `FUN-${caseSequence + index}`,
          type: 'functional',
          moduleId,
          name: item.用例名称,
          priority: item.用例等级,
          status: '正常',
          maintainer: author?.name ?? '江珊',
          creator: author?.name ?? '江珊',
          updatedAt: '刚刚',
          requirementId: item.需求ID || undefined,
          precondition: item.前置条件,
          steps: item.用例步骤,
          expectedResult: item.预期结果,
          iteration: item.归属迭代,
          isSmoke: false,
        };
        return created;
      });
      storageIdSequence += createdCases.length;
      caseSequence += createdCases.length;
      testCases = [...createdCases, ...testCases];
      return respond({
        saved_cases: createdCases.map((created) => ({
          id: created.storageId,
          code: created.id,
          title: created.name,
          module_id: created.moduleId,
        })),
      });
    },

    async confirmXMindTask(taskId: number, input: { moduleId: string }) {
      const task = xmindTasks.find((item) => item.id === taskId);
      if (!task) throw new Error('XMind 生成任务不存在');
      if (task.status !== 'WAITING_REVIEW') throw new Error('XMind 任务尚未准备好审核');
      // 合并后任务会结束，必须全部剩余用例审核通过，避免部分入库后无法继续审核。
      const approvedCases = task.cases.filter((item) => item.reviewStatus === 'passed');
      if (approvedCases.length !== task.cases.length || approvedCases.length === 0) {
        throw new Error('请完成全部用例审核后再合并');
      }
      // 单目标模块：把所有通过用例的目录都映射到同一模块，交给批量 confirmXMind 创建。
      const moduleMapping: Record<string, string> = {};
      for (const caseItem of approvedCases) {
        const directory = caseItem.用例目录 ?? '';
        if (directory && !(directory in moduleMapping)) {
          moduleMapping[directory] = input.moduleId;
        }
      }
      const result = await this.confirmXMind({
        uploaderId: task.uploaderId,
        moduleMapping,
        cases: approvedCases,
      });
      task.moduleMapping = {};
      task.status = 'COMPLETED';
      return result;
    },

    async exportXMind(cases: XMindGeneratedCase[]): Promise<Blob> {
      const { utils, write } = await import('xlsx');
      const headers = [
        '用例目录', '用例名称', '需求ID', '前置条件', '用例步骤', '预期结果',
        '用例类型', '用例状态', '用例等级', '创建人', '归属迭代', '是否冒烟',
        'OS官网', '百丽环境', 'sass环境',
      ];
      const workbook = utils.book_new();
      // Mock 导出与后端一致：展示模板使用中文枚举，环境扩展列暂不填充。
      const priorityLabels: Record<string, string> = { 高: '高', 中: '中', 低: '低', P0: '高', P1: '中', P2: '低', P3: '低' };
      const rows = cases.map((item) => [
        item.用例目录 ?? '',
        item.用例名称 ?? '',
        item.需求ID ?? '',
        item.前置条件 ?? '',
        item.用例步骤 ?? '',
        item.预期结果 ?? '',
        '功能测试',
        '正常',
        priorityLabels[item.用例等级] ?? '中',
        item.创建人 ?? '',
        item.归属迭代 ?? '',
        item.是否冒烟 ?? '否',
        '',
        '',
        '',
      ]);
      const sheet = utils.aoa_to_sheet([headers, ...rows]);
      utils.book_append_sheet(workbook, sheet, 'Sheet1');
      const output = write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
      return new Blob([output], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
    },

    async deleteXMindTask(taskId: number) {
      // 内存数据无需持久化；保持与真实后端一致的语义：运行中任务不允许删除。
      const target = xmindTasks.find((task) => task.id === taskId);
      if (!target) throw new Error('XMind 生成任务不存在');
      if (target.status === 'RUNNING') throw new Error('运行中的 XMind 任务无法删除');
      xmindTasks = xmindTasks.filter((task) => task.id !== taskId);
    },

    async cancelXMindTask(taskId: number): Promise<XMindTaskRecord> {
      // 仅排队中/生成中可取消；终态任务取消无意义，直接拒绝以保持语义一致。
      const target = xmindTasks.find((task) => task.id === taskId);
      if (!target) throw new Error('XMind 生成任务不存在');
      if (target.status !== 'PENDING' && target.status !== 'RUNNING') {
        throw new Error('只有排队中或生成中的 XMind 任务可以取消');
      }
      target.status = 'CANCELLED';
      target.lockedAt = null;
      target.lastError = null;
      target.generationLog = `${target.generationLog ?? ''}\n[${new Date().toISOString()}] INFO 任务已取消：用户主动取消生成`;
      const { tree, cases, moduleMapping, ...record } = target;
      return respond(record);
    },

    async updateXMindTaskCase(taskId: number, caseId: string, input: XMindCaseUpdateInput) {
      // 内存实现：仅待审核任务可编辑，按 tempId 定位并更新单条用例。
      const task = xmindTasks.find((item) => item.id === taskId);
      if (!task) throw new Error('XMind 生成任务不存在');
      if (task.status !== 'WAITING_REVIEW') throw new Error('XMind 任务尚未准备好审核');
      const target = task.cases.find((item) => item.tempId === caseId);
      if (!target) throw new Error('XMind 用例不存在');
      Object.assign(target, input);
      return respond(task);
    },

    async approveAllXMindTaskCases(taskId: number) {
      // 与真实接口一致，只更新待审核任务的预览，不改变任务状态或入库。
      const task = xmindTasks.find((item) => item.id === taskId);
      if (!task) throw new Error('XMind 生成任务不存在');
      if (task.status !== 'WAITING_REVIEW') throw new Error('XMind 任务尚未准备好审核');
      task.cases = task.cases.map((item) => ({ ...item, reviewStatus: 'passed' }));
      return respond(task);
    },

    async deleteXMindTaskCase(taskId: number, caseId: string) {
      // 内存实现：仅待审核任务可删，按 tempId 剔除单条用例。
      const task = xmindTasks.find((item) => item.id === taskId);
      if (!task) throw new Error('XMind 生成任务不存在');
      if (task.status !== 'WAITING_REVIEW') throw new Error('XMind 任务尚未准备好审核');
      const target = task.cases.find((item) => item.tempId === caseId);
      if (!target) throw new Error('XMind 用例不存在');
      task.cases = task.cases.filter((item) => item.tempId !== caseId);
      task.parsedCasesCount = task.cases.length;
      return respond(task);
    },

    async debugApiCase(input: ApiDebugInput) {
      const statusAssertion = input.assertions.find((assertion) => assertion.type === 'statusCode');
      const statusCode = Number(statusAssertion?.expected || input.expectedCode);
      const assertions = input.assertions.map((assertion) => ({
        type: assertion.type,
        expression:
          assertion.type === 'statusCode'
            ? 'response.status'
            : assertion.type === 'responseTime'
              ? 'response.time_ms'
              : assertion.target,
        expected: assertion.expected,
        actual:
          assertion.type === 'statusCode'
            ? String(statusCode)
            : assertion.type === 'responseTime'
              ? '36'
              : assertion.expected,
        passed: true,
      }));
      return respond({
        success: true,
        requestData: {
          method: input.method,
          url: input.url,
          headers: input.headers,
          body: input.bodyType === 'json' && input.bodyContent
            ? JSON.parse(input.bodyContent)
            : null,
        },
        statusCode,
        responseTimeMs: 36,
        responseHeaders: { 'content-type': 'application/json' },
        responseBody: {
          code: 0,
          message: 'success',
          data: { requestId: 'debug-request-001' },
        },
        assertions,
        extracts: Object.fromEntries(
          input.extracts.map((item) => [item.name, `mock:${item.jsonPath}`]),
        ),
      });
    },

    async debugUiCase(input: UiDebugInput) {
      return respond({
        success: true,
        status: 'PASSED' as const,
        durationMs: input.steps.length * 24,
        stepResults: input.steps.map((step) => ({
          stepIndex: step.stepIndex,
          action: step.action,
          status: 'PASSED' as const,
          durationMs: 24,
        })),
        logs: input.steps.map((step) => `步骤 ${step.stepIndex} 执行成功`),
        screenshotUrl: null,
        videoUrl: '/uploads/executions/debug-demo.webm',
        traceUrl: 'http://localhost:8000/uploads/executions/debug-demo.trace.zip',
        errorMessage: null,
      });
    },

    async analyzeAnomaly(input: AnomalyAnalysisInput) {
      // Mock 模式提供稳定的结构化结果，让离线演示也能完整走通结果与反馈流程。
      const content = input.content.trim();
      const hasTimeout = /timeout|超时/i.test(content);
      const result: AnomalyAnalysisResult = {
        analysisId: anomalySequence++,
        sourceType: input.sourceType ?? 'TEXT',
        sourceId: input.sourceId ?? null,
        status: 'COMPLETED',
        createdAt: new Date().toISOString(),
        helpful: null,
        modelName: 'mock-anomaly-model',
        summary: hasTimeout ? '请求或依赖服务响应超时，导致测试未按预期完成。' : '已识别到测试输入中的异常线索，建议结合上下文继续排查。',
        category: hasTimeout ? 'NETWORK' : 'APPLICATION',
        severity: hasTimeout ? 'HIGH' : 'MEDIUM',
        possibleCauses: [
          {
            cause: hasTimeout ? '依赖服务响应时间超过客户端或网关限制' : '应用返回了与预期不一致的结果',
            level: hasTimeout ? 'HIGH' : 'MEDIUM',
            evidence: content.slice(0, 160) || '用户提供了测试上下文但没有粘贴原始异常文本',
          },
        ],
        analysisBasis: ['已读取用户提交的异常内容和测试上下文'],
        suggestions: ['检查异常发生前后的完整日志', '核对测试环境与依赖服务状态'],
        solutions: ['修复配置或依赖服务后重新执行同一测试用例'],
        verification: ['重新执行测试并确认响应恢复为预期结果'],
        requiredInformation: content ? [] : ['请补充完整错误信息和异常发生时间'],
        risk: 'NONE',
      };
      anomalyHistory = [result, ...anomalyHistory];
      return respond(result);
    },

    async analyzeAnomalyFile(input: AnomalyFileAnalysisInput) {
      // 保留单文件方法给已有调用方，实际读取逻辑统一复用批量 Mock。
      return this.analyzeAnomalyFiles({
        files: [input.file],
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        context: input.context,
        additionalDescription: input.additionalDescription,
      });
    },

    async analyzeAnomalyFiles(input: AnomalyFilesAnalysisInput) {
      // Mock 同样按文件边界拼接内容，方便离线演示验证多选上传和 ZIP 文件名提示。
      const content = (await Promise.all(input.files.map(async (file) => {
        if (file.type.startsWith('text/') || /\.(txt|log|json|xml|ya?ml)$/i.test(file.name)) {
          return `${file.name}\n${await file.text()}`;
        }
        // 浏览器 Mock 不引入额外解压依赖，只展示归档边界；真实 API 会解析其中的成员。
        if (/\.zip$/i.test(file.name)) return `压缩包：${file.name}（提交到服务端后自动解压）`;
        return `截图文件：${file.name}`;
      }))).join('\n\n');
      return this.analyzeAnomaly({
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        content,
        context: input.context,
        additionalDescription: input.additionalDescription,
      });
    },

    async listAnomalyHistory(page = 1, pageSize = 20): Promise<AnomalyHistoryResult> {
      // Mock 历史与真实接口保持相同分页字段，页面无需区分运行模式。
      const start = (page - 1) * pageSize;
      return respond({
        items: anomalyHistory.slice(start, start + pageSize),
        page,
        pageSize,
        total: anomalyHistory.length,
      });
    },

    async feedbackAnomaly(analysisId: number, helpful: boolean) {
      const target = anomalyHistory.find((item) => item.analysisId === analysisId);
      if (!target) throw new Error('异常分析记录不存在');
      target.helpful = helpful;
      return respond(target);
    },
  };
}
