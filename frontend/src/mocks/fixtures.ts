/**
 * Mock 服务使用的演示数据：模块、系统设置、用例、用户与角色。
 */
import {
  type PermissionRole,
  type SystemSettings,
  type TestCaseRecord,
  type TestModule,
  type UserRecord,
} from '../services/contracts';

export const initialTestModules: TestModule[] = [
  {
    id: 'core',
    name: '核心模块',
    projectId: 1,
    moduleType: 'functional',
    // 树中隐藏内置分组时，子目录仍保留真实的父目录 ID。
    children: [
      { id: 'auth', name: '鉴权', parentId: 'core', projectId: 1, moduleType: 'functional', children: [] },
      { id: 'payments', name: '支付', parentId: 'core', projectId: 1, moduleType: 'functional', children: [] },
      { id: 'profile', name: '用户资料', parentId: 'core', projectId: 1, moduleType: 'functional', children: [] },
    ],
  },
];

export const initialSystemSettings: SystemSettings = {
  general: {
    platformName: '测试平台',
    announcement: '',
    caseNumberPrefix: 'TC-',
  },
  execution: {
    environments: [
      { id: 'dev', name: 'DEV', baseUrl: 'https://dev-api.example.com' },
      { id: 'test', name: 'TEST', baseUrl: 'https://test-api.example.com' },
    ],
    defaultEnvironmentId: 'test',
    globalHeaders: {},
    defaultIterations: 1,
    defaultRampUpTime: 0,
    retryCount: 1,
    apiTimeoutMs: 30000,
  },
  notifications: {
    wechatWork: '',
    feishu: '',
    dingtalk: '',
  },
  ai: {
    apiKey: '',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-5.6',
  },
};

export const initialTestCases: TestCaseRecord[] = [
  {
    storageId: 1,
    id: 'FUN-12583',
    type: 'functional',
    moduleId: 'auth',
    name: '用户登录成功',
    priority: '高',
    status: '正常',
    requirementId: 'REQ-1001',
    precondition: '用户账号已启用',
    steps: '1. 打开登录页\n2. 输入正确账号和密码\n3. 点击登录',
    expectedResult: '登录成功并进入首页',
    iteration: 'Sprint 12',
    isSmoke: true,
    maintainer: '江珊',
    creator: '江珊',
    updatedAt: '8 分钟前',
  },
  {
    storageId: 2,
    id: 'UI-13533',
    type: 'ui',
    moduleId: 'auth',
    name: '登录表单校验',
    priority: '中',
    status: '正常',
    maintainer: '沈怡',
    creator: '沈怡',
    updatedAt: '24 分钟前',
  },
  {
    storageId: 3,
    id: 'API-253301',
    type: 'api',
    moduleId: 'auth',
    name: '用户资料查询',
    priority: '高',
    status: '正常',
    maintainer: '江珊',
    creator: '江珊',
    updatedAt: '今天 09:42',
    endpoint: '/api/users/profile',
    method: 'GET',
    expectedStatus: 200,
  },
  {
    storageId: 4,
    id: 'API-253302',
    type: 'api',
    moduleId: 'payments',
    name: '创建支付订单',
    priority: '中',
    status: '正常',
    maintainer: '林然',
    creator: '林然',
    updatedAt: '昨天 16:20',
    endpoint: '/api/payments',
    method: 'POST',
    expectedStatus: 201,
  },
  {
    storageId: 5,
    id: 'API-253303',
    type: 'api',
    moduleId: 'auth',
    name: '用户登录',
    priority: '高',
    status: '正常',
    maintainer: '江珊',
    creator: '江珊',
    updatedAt: '1 小时前',
    endpoint: '/api/auth/login',
    method: 'POST',
    expectedStatus: 200,
  },
  {
    storageId: 6,
    id: 'FUN-12584',
    type: 'functional',
    moduleId: 'payments',
    name: '订单退款成功',
    priority: '中',
    status: '正常',
    requirementId: 'REQ-1028',
    precondition: '订单已支付且在退款期限内',
    steps: '1. 打开订单详情\n2. 发起退款\n3. 确认退款',
    expectedResult: '退款成功，订单状态更新为已退款',
    iteration: 'Sprint 12',
    isSmoke: false,
    maintainer: '林然',
    creator: '林然',
    updatedAt: '昨天 18:10',
  },
  {
    storageId: 7,
    id: 'UI-13534',
    type: 'ui',
    moduleId: 'payments',
    name: '支付结果页展示',
    priority: '低',
    status: '正常',
    maintainer: '沈怡',
    creator: '沈怡',
    updatedAt: '昨天 15:45',
  },
];

export const initialUsers: UserRecord[] = [
  {
    id: 'USR-1001',
    name: '江珊',
    email: 'jiangshan@example.com',
    department: '质量保障部',
    role: '测试负责人',
    enabled: true,
  },
  {
    id: 'USR-1002',
    name: '林然',
    email: 'linran@example.com',
    department: '研发部',
    role: '开发人员',
    enabled: true,
  },
];

export const initialRoles: PermissionRole[] = [
  {
    id: '1',
    name: '测试负责人',
    permissions: {
      caseView: true,
      caseEdit: true,
      xmindConvert: true,
      personnelManage: true,
      systemSettings: true,
    },
  },
  {
    id: '2',
    name: '测试工程师',
    permissions: {
      caseView: true,
      caseEdit: true,
      xmindConvert: true,
      personnelManage: false,
      systemSettings: false,
    },
  },
  {
    id: '3',
    name: '开发人员',
    permissions: {
      caseView: true,
      caseEdit: false,
      xmindConvert: false,
      personnelManage: false,
      systemSettings: false,
    },
  },
];
