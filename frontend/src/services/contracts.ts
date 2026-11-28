/**
 * 前端服务的领域类型与批量约束。
 */

// ===== 基础枚举 =====
export type TestCaseType = 'functional' | 'api' | 'ui';
// 页面、生成、审核和后端接口共用产品中文等级；审核状态不再混入用例状态。
export type Priority = '高' | '中' | '低';
export type TestCaseStatus = '正常';
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';
export type ApiBodyType = 'none' | 'json' | 'form-data' | 'x-www-form-urlencoded';
export type ApiAssertionType = 'statusCode' | 'jsonPath' | 'responseTime';
export type ApiComparison = 'equals' | 'contains' | 'notNull';
export type UiAction = 'click' | 'input' | 'navigate' | 'hover' | 'wait' | 'assert';
export type UiLocatorType = 'xpath' | 'css' | 'id' | 'text';
export type UiAssertion = 'none' | 'textEquals' | 'isVisible' | 'urlEquals';
/** 角色名称由角色配置维护，因此不能再限制为固定的演示角色联合类型。 */
export type UserRole = string;
export type PermissionKey =
  | 'caseView'
  | 'caseEdit'
  | 'xmindConvert'
  | 'personnelManage'
  | 'systemSettings';

// ===== 用例 =====
export interface TestCaseRecord {
  storageId: number;
  id: string;
  type: TestCaseType;
  moduleId: string;
  moduleName?: string;
  name: string;
  priority: Priority;
  status: TestCaseStatus;
  maintainer: string;
  creator: string;
  updatedAt: string;
  requirementId?: string;
  precondition?: string;
  steps?: string;
  expectedResult?: string;
  iteration?: string;
  isSmoke?: boolean;
  endpoint?: string;
  method?: HttpMethod;
  expectedStatus?: number;
  apiDetails?: ApiAutomationCaseDetails;
  uiDetails?: UiAutomationCaseDetails;
}

export interface PaginatedResult<T> {
  /** 通用分页结果结构。 */
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

// ===== 模块 =====
export interface TestModule {
  id: string;
  name: string;
  projectId: number;
  parentId?: string;
  moduleType?: TestCaseType;
  children: TestModule[];
}

export interface CreateTestModuleInput {
  name: string;
  parentId?: string;
  projectId?: number;
  moduleType: TestCaseType;
}

export interface UpdateTestModuleInput {
  name?: string;
  /** 不传时保留父目录；传 null 时移到根目录。 */
  parentId?: string | null;
}

// ===== API 自动化详情 =====
export interface ApiKeyValueItem {
  enabled: boolean;
  key: string;
  value: string;
}

export interface ApiResponseAssertion {
  type: ApiAssertionType;
  target: string;
  comparison: ApiComparison;
  expected: string;
}

export interface ApiExtractVariable {
  name: string;
  jsonPath: string;
}

export interface ApiAutomationCaseDetails {
  headers: ApiKeyValueItem[];
  queryParams: ApiKeyValueItem[];
  bodyType: ApiBodyType;
  bodyContent: string;
  bodyFields: ApiKeyValueItem[];
  assertions: ApiResponseAssertion[];
  extracts: ApiExtractVariable[];
}

// ===== UI 自动化详情 =====
export interface UiAutomationStep {
  action: UiAction;
  locatorType: UiLocatorType;
  target: string;
  value: string;
  assertion: UiAssertion;
  expected: string;
}

export interface UiAutomationCaseDetails {
  description: string;
  dependencyCaseId?: number;
  browser: 'chrome' | 'firefox';
  environment: string;
  timeoutSeconds: number;
  retryCount: number;
  steps: UiAutomationStep[];
}

// ===== 查询与创建 =====
export interface TestCaseQuery {
  type?: TestCaseType;
  moduleId?: string;
  keyword?: string;
  priority?: Priority;
  status?: TestCaseStatus;
  creatorId?: number;
  iteration?: string;
  isSmoke?: boolean;
}

export interface TestCaseFilterOptions {
  iterations: string[];
  creators: Array<{ id: number; name: string }>;
}

export interface CreateTestCaseInput {
  type: TestCaseType;
  authorId?: number;
  moduleId: string;
  name: string;
  priority: Priority;
  status: TestCaseStatus;
  requirementId?: string;
  precondition?: string;
  steps?: string;
  expectedResult?: string;
  iteration?: string;
  isSmoke?: boolean;
  endpoint?: string;
  method?: HttpMethod;
  expectedStatus?: number;
  apiDetails?: ApiAutomationCaseDetails;
  uiDetails?: UiAutomationCaseDetails;
}

export type UpdateTestCaseInput = Omit<CreateTestCaseInput, 'type'>;

/** 批量编辑只提交已选的公共字段，保留每条用例的创建人及自动化配置。 */
export type BulkTestCaseChanges = Partial<Pick<UpdateTestCaseInput,
  'moduleId' | 'priority' | 'status' | 'requirementId' | 'precondition' |
  'steps' | 'expectedResult' | 'iteration' | 'isSmoke'
>>;

/** 与后端同时约束批量请求规模，供真实界面与 Mock 适配器共用。 */
export const MAX_BULK_TEST_CASE_COUNT = 500;

/** 选中项以用例编号传输，与当前列表分页及数字主键复用无关。 */
export interface BulkTestCaseUpdateInput {
  caseCodes: string[];
  caseType: TestCaseType;
  changes: BulkTestCaseChanges;
}

export interface TestCaseImportResult {
  importedCount: number;
  codes: string[];
}

// ===== XMind =====
export interface XMindTreeNode {
  title: string;
  children: XMindTreeNode[];
}

export type XMindTaskStatus = 'PENDING' | 'RUNNING' | 'WAITING_REVIEW' | 'FAILED' | 'COMPLETED' | 'CANCELLED';

/** 用例审核状态：待审核 / 通过 / 待修改。合并时仅取 passed 写入正式用例库。 */
export type XMindCaseReviewStatus = 'pending' | 'passed' | 'needs_modification';

export interface XMindGeneratedCase {
  用例目录: string;
  用例名称: string;
  需求ID: string;
  前置条件: string;
  用例类型: '功能测试';
  用例状态: TestCaseStatus;
  用例等级: Priority;
  创建人: string;
  归属迭代: string;
  用例步骤: string;
  预期结果: string;
  /** 外部功能用例模板中的冒烟标记；旧任务没有该字段时按“否”展示。 */
  是否冒烟?: '是' | '否';
  /** 前端/后端生成的稳定标识，用于定位单条用例（增删改与勾选用）。 */
  tempId?: string;
  /** 审核状态，由审核界面驱动。 */
  reviewStatus?: XMindCaseReviewStatus;
  /** 审核评价（待修改或退回时填写）。 */
  reviewNote?: string;
}

/** 单条用例更新请求：所有字段可选，仅提交需要修改的部分。 */
export interface XMindCaseUpdateInput {
  reviewStatus?: XMindCaseReviewStatus;
  reviewNote?: string;
  用例目录?: string;
  用例名称?: string;
  需求ID?: string;
  前置条件?: string;
  用例等级?: string;
  归属迭代?: string;
  用例步骤?: string;
  预期结果?: string;
}

export interface XMindTaskRecord {
  id: number;
  fileName: string;
  fileUrl: string;
  uploaderId: number;
  uploaderName: string;
  status: XMindTaskStatus;
  parsedCasesCount: number;
  attempts: number;
  availableAt: string;
  lockedAt?: string | null;
  lastError?: string | null;
  /** 服务端按阶段保存的生成日志，旧任务可能为空。 */
  generationLog?: string | null;
  createdAt: string;
}

export interface XMindTaskDetail extends XMindTaskRecord {
  tree: XMindTreeNode[];
  cases: XMindGeneratedCase[];
  moduleMapping: Record<string, string>;
}

export type XMindGenerationResult = XMindTaskDetail;

export interface XMindTaskListResult extends PaginatedResult<XMindTaskRecord> {}

export interface XMindConfirmInput {
  uploaderId: number;
  moduleMapping: Record<string, string>;
  cases: XMindGeneratedCase[];
}

export interface XMindTaskConfirmInput {
  /** 合并目标模块：整任务共用，所有通过用例统一入库到该模块。 */
  moduleId: string;
}

export interface XMindConfirmResult {
  saved_cases: Array<{
    id: number;
    code: string;
    title: string;
    module_id: string;
  }>;
}

// ===== 人员与角色 =====
export interface UserRecord {
  id: string;
  name: string;
  email: string;
  department: string;
  role: UserRole;
  enabled: boolean;
}

export interface CreateUserInput {
  name: string;
  email: string;
  department: string;
  role: UserRole;
  password: string;
}

export interface UpdateUserRoleInput {
  role: UserRole;
}

export interface PermissionRole {
  id: string;
  name: UserRole;
  permissions: Record<PermissionKey, boolean>;
}

export interface CreateRoleInput {
  name: string;
}

export interface UpdateRoleInput {
  name: string;
}

// ===== 仪表盘与系统设置 =====
export interface DashboardData {
  counts: Record<TestCaseType, number>;
  total: number;
  recentCases: TestCaseRecord[];
}

export type NotificationChannel = 'wechatWork' | 'feishu' | 'dingtalk';

export interface TestEnvironment {
  id: string;
  name: string;
  baseUrl: string;
}

export interface SystemSettings {
  general: {
    platformName: string;
    announcement: string;
    caseNumberPrefix: string;
  };
  execution: {
    environments: TestEnvironment[];
    defaultEnvironmentId: string;
    globalHeaders: Record<string, string>;
    defaultIterations: number;
    defaultRampUpTime: number;
    retryCount: number;
    apiTimeoutMs: number;
  };
  notifications: Record<NotificationChannel, string>;
  ai: {
    apiKey: string;
    baseUrl: string;
    defaultModel: string;
  };
}

export interface TestWebhookConnectionInput {
  channel: NotificationChannel;
  webhookUrl: string;
}

/** 模型目录使用表单中的连接信息，不需要保存设置。 */
export type ModelCatalogInput = Pick<SystemSettings['ai'], 'baseUrl' | 'apiKey'>;

/** 服务商当前返回的、可直接保存为默认模型的 ID。 */
export interface ModelCatalog {
  models: string[];
}

export interface TestConnectionResult {
  success: boolean;
  message: string;
}

// ===== 执行 =====
export type ExecutionStatus = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
export type ExecutionDetailStatus = 'PENDING' | 'RUNNING' | 'PASSED' | 'FAILED' | 'SKIPPED';

export interface UiExecutionInput {
  projectId: number;
  suiteIds: number[];
  environment: string;
  browser: 'chrome' | 'firefox' | 'safari' | 'edge';
  headless: boolean;
  concurrency: number;
}

export interface ExecutionStart {
  executionId: string;
  status: ExecutionStatus;
  startTime?: string;
}

export interface UiExecutionCase {
  caseId: number;
  caseName: string;
  browser: UiExecutionInput['browser'];
  status: ExecutionDetailStatus;
  durationMs: number;
  errorMessage?: string | null;
  screenshotUrl?: string | null;
  videoUrl?: string | null;
  traceUrl?: string | null;
  steps?: Array<Record<string, unknown> | string>;
  logs?: string[];
}

export interface UiExecutionResult {
  executionId: string;
  status: ExecutionStatus;
  summary: {
    total: number;
    passed: number;
    failed: number;
    running: number;
    pending: number;
    durationMs: number;
  };
  cases: UiExecutionCase[];
}

export interface ApiExecutionInput {
  projectId: number;
  suiteIds: number[];
  /** 系统设置中的环境标识，例如 dev/test；执行器据此解析 Base URL。 */
  environment: string;
  globalHeaders: Record<string, string>;
  iterations: number;
  rampUpTime: number;
}

export interface ApiAssertionResult {
  expression: string;
  passed: boolean;
  actual?: string;
}

export interface ApiExecutionResult {
  apiId: number;
  name: string;
  method: HttpMethod;
  url: string;
  responseCode: number | null;
  responseTimeMs: number;
  status: ExecutionDetailStatus;
  requestData: {
    headers: Record<string, string>;
    body: unknown;
  };
  responseData: unknown;
  assertions: ApiAssertionResult[];
}

export interface ApiExecutionReport {
  executionId: string;
  status: ExecutionStatus;
  summary: {
    totalApi: number;
    passedApi: number;
    failedApi: number;
    pendingApi: number;
    avgResponseTimeMs: number;
  };
  results: ApiExecutionResult[];
}

// ===== AI 异常分析 =====
export type AnomalySourceType = 'TEXT' | 'LOG' | 'SCREENSHOT' | 'FILE' | 'EXECUTION';
export type AnomalySeverity = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';
export type AnomalyRisk = 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';

/** 测试执行上下文：从执行结果页带入分析页，避免用户重复复制证据。 */
export interface AnomalyContext {
  projectId?: number;
  testCaseId?: number;
  executionId?: string;
  project?: string;
  testCase?: string;
  environment?: string;
  step?: string;
  expected?: string;
  actual?: string;
  request?: unknown;
  response?: unknown;
  log?: string;
  screenshotUrl?: string | null;
}

export interface AnomalyAnalysisInput {
  sourceType?: AnomalySourceType;
  sourceId?: string;
  content: string;
  context?: AnomalyContext;
  additionalDescription?: string;
}

export interface AnomalyFileAnalysisInput {
  file: File;
  sourceType: Extract<AnomalySourceType, 'SCREENSHOT' | 'FILE' | 'LOG'>;
  sourceId?: string;
  context?: AnomalyContext;
  additionalDescription?: string;
}

/** 批量异常证据上传输入；文件会在后端合并成一次分析上下文。 */
export interface AnomalyFilesAnalysisInput {
  files: File[];
  sourceType: Extract<AnomalySourceType, 'SCREENSHOT' | 'FILE' | 'LOG'>;
  sourceId?: string;
  context?: AnomalyContext;
  additionalDescription?: string;
}

export interface AnomalyPossibleCause {
  cause: string;
  level: AnomalySeverity;
  evidence: string;
}

export interface AnomalyAnalysisResult {
  analysisId: number;
  sourceType: AnomalySourceType;
  sourceId?: string | null;
  status: 'COMPLETED' | 'FAILED';
  createdAt: string;
  helpful?: boolean | null;
  modelName?: string | null;
  summary: string;
  category: string;
  severity: AnomalySeverity;
  possibleCauses: AnomalyPossibleCause[];
  analysisBasis: string[];
  suggestions: string[];
  solutions: string[];
  verification: string[];
  requiredInformation: string[];
  risk: AnomalyRisk;
}

export interface AnomalyHistoryResult {
  items: AnomalyAnalysisResult[];
  page: number;
  pageSize: number;
  total: number;
}

// ===== 调试 =====
export interface ApiDebugInput {
  environment?: string;
  variables: Record<string, string>;
  url: string;
  method: HttpMethod;
  expectedCode: number;
  headers: Record<string, string>;
  queryParams: ApiKeyValueItem[];
  bodyType: ApiBodyType;
  bodyContent?: string;
  bodyFields: ApiKeyValueItem[];
  assertions: ApiResponseAssertion[];
  extracts: ApiExtractVariable[];
}

export interface ApiDebugAssertionResult {
  type: ApiAssertionType;
  expression: string;
  expected: string;
  actual: string;
  passed: boolean;
}

export interface ApiDebugResult {
  success: boolean;
  error?: string;
  requestData: {
    method: HttpMethod;
    url: string;
    headers: Record<string, string>;
    body: unknown;
  } | null;
  statusCode: number | null;
  responseTimeMs: number;
  responseHeaders: Record<string, string>;
  responseBody: unknown;
  assertions: ApiDebugAssertionResult[];
  extracts: Record<string, unknown>;
}

export interface UiDebugStep extends UiAutomationStep {
  stepIndex: number;
}

export interface UiDebugInput {
  environment: string;
  variables: Record<string, string>;
  browser: 'chrome' | 'firefox' | 'safari' | 'edge';
  headless: boolean;
  timeoutSeconds: number;
  steps: UiDebugStep[];
}

export interface UiDebugStepResult {
  stepIndex: number;
  action?: UiAction;
  status: ExecutionDetailStatus;
  durationMs: number;
  errorMessage?: string | null;
}

export interface UiDebugResult {
  success: boolean;
  status: ExecutionDetailStatus;
  durationMs: number;
  stepResults: UiDebugStepResult[];
  logs: string[];
  screenshotUrl: string | null;
  videoUrl: string | null;
  traceUrl: string | null;
  errorMessage: string | null;
}

// ===== 平台服务接口 =====
export interface PlatformService {
  getDashboard(): Promise<DashboardData>;
  listTestModules(projectId?: number, moduleType?: TestCaseType): Promise<TestModule[]>;
  createTestModule(input: CreateTestModuleInput): Promise<TestModule>;
  updateTestModule(moduleId: string, input: UpdateTestModuleInput): Promise<TestModule>;
  /** 确认删除目录内的用例后，由调用方显式开启级联删除。 */
  deleteTestModule(moduleId: string, options?: { deleteCases?: boolean }): Promise<void>;
  getTestCaseFilterOptions(type?: TestCaseType): Promise<TestCaseFilterOptions>;
  listTestCases(query?: TestCaseQuery): Promise<TestCaseRecord[]>;
  listTestCasesPage(query?: TestCaseQuery, page?: number, pageSize?: number): Promise<PaginatedResult<TestCaseRecord>>;
  createTestCase(input: CreateTestCaseInput): Promise<TestCaseRecord>;
  updateTestCase(storageId: number, input: UpdateTestCaseInput): Promise<TestCaseRecord>;
  /** 一次修改所有选中用例；返回实际处理的用例数。 */
  bulkUpdateTestCases(input: BulkTestCaseUpdateInput): Promise<number>;
  deleteTestCase(storageId: number): Promise<void>;
  importTestCases(file: File, moduleId?: string): Promise<TestCaseImportResult>;
  /** 按当前筛选条件导出测试用例，功能用例使用标准导入模板表头。 */
  exportTestCases(query?: TestCaseQuery): Promise<Blob>;
  listUsers(): Promise<UserRecord[]>;
  addUser(input: CreateUserInput): Promise<UserRecord>;
  updateUserRole(id: string, input: UpdateUserRoleInput): Promise<UserRecord>;
  setUserEnabled(id: string, enabled: boolean): Promise<void>;
  deleteUser(id: string): Promise<void>;
  listRoles(): Promise<PermissionRole[]>;
  createRole(input: CreateRoleInput): Promise<PermissionRole>;
  updateRole(id: string, input: UpdateRoleInput): Promise<PermissionRole>;
  updateRolePermissions(
    id: string,
    permissions: PermissionRole['permissions'],
  ): Promise<PermissionRole>;
  getSystemSettings(): Promise<SystemSettings>;
  updateSystemSettings(settings: SystemSettings): Promise<SystemSettings>;
  /** 查询指定连接的模型目录；表单修改后可取消旧请求。 */
  listAiModels(input: ModelCatalogInput, signal?: AbortSignal): Promise<ModelCatalog>;
  testWebhookConnection(input: TestWebhookConnectionInput): Promise<TestConnectionResult>;
  startUiExecution(input: UiExecutionInput): Promise<ExecutionStart>;
  /** 获取每个 UI 用例最近一次持久化执行结果，用于页面刷新后恢复状态。 */
  getLatestUiExecutionCases(): Promise<UiExecutionCase[]>;
  getUiExecution(executionId: string): Promise<UiExecutionResult>;
  stopUiExecution(executionId: string): Promise<void>;
  startApiExecution(input: ApiExecutionInput): Promise<ExecutionStart>;
  getApiExecutionReport(executionId: string): Promise<ApiExecutionReport>;
  stopApiExecution(executionId: string): Promise<void>;
  debugApiCase(input: ApiDebugInput): Promise<ApiDebugResult>;
  debugUiCase(input: UiDebugInput): Promise<UiDebugResult>;
  /** 分析粘贴文本或执行上下文。 */
  analyzeAnomaly(input: AnomalyAnalysisInput): Promise<AnomalyAnalysisResult>;
  /** 分析日志/文本文件或截图。 */
  analyzeAnomalyFile(input: AnomalyFileAnalysisInput): Promise<AnomalyAnalysisResult>;
  /** 批量分析日志、截图或 ZIP 归档；后端会自动解包并聚合证据。 */
  analyzeAnomalyFiles(input: AnomalyFilesAnalysisInput): Promise<AnomalyAnalysisResult>;
  /** 分页读取当前用户的异常分析记录。 */
  listAnomalyHistory(page?: number, pageSize?: number): Promise<AnomalyHistoryResult>;
  /** 保存当前用户对分析结果的帮助反馈。 */
  feedbackAnomaly(analysisId: number, helpful: boolean): Promise<AnomalyAnalysisResult>;
  generateXMind(
    file: File,
    uploaderId?: number,
    signal?: AbortSignal,
  ): Promise<XMindTaskDetail>;
  listXMindTasks(page?: number, pageSize?: number, status?: XMindTaskStatus): Promise<PaginatedResult<XMindTaskRecord>>;
  getXMindTask(taskId: number): Promise<XMindTaskDetail>;
  retryXMindTask(taskId: number): Promise<XMindTaskDetail>;
  confirmXMind(input: XMindConfirmInput): Promise<XMindConfirmResult>;
  confirmXMindTask(taskId: number, input: XMindTaskConfirmInput): Promise<XMindConfirmResult>;
  exportXMind(cases: XMindGeneratedCase[]): Promise<Blob>;
  /** 删除 XMind 生成任务（运行中的任务需先取消/等待完成）。 */
  deleteXMindTask(taskId: number): Promise<void>;
  /** 取消生成中的 XMind 任务（仅排队中/生成中可取消，终态任务拒绝）。 */
  cancelXMindTask(taskId: number): Promise<XMindTaskRecord>;
  /** 更新单条预览用例：审核状态、评价或可编辑字段。 */
  updateXMindTaskCase(taskId: number, caseId: string, input: XMindCaseUpdateInput): Promise<XMindTaskDetail>;
  /** 确认当前任务的全部预览用例通过；合并入库仍需单独执行。 */
  approveAllXMindTaskCases(taskId: number): Promise<XMindTaskDetail>;
  /** 删除单条预览用例。 */
  deleteXMindTaskCase(taskId: number, caseId: string): Promise<XMindTaskDetail>;
}
