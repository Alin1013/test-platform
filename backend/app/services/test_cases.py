"""用例与模块服务：模块树、用例 CRUD、筛选查询与序列化。"""

from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import InstrumentedAttribute, Session, selectinload

from ..models import ApiCaseDetails, Module, TestCase, UiCaseDetails, User
from ..schemas import BulkTestCaseUpdate, TestCaseCreate, TestCaseUpdate, TestModuleCreate, TestModuleUpdate


def module_tree(session: Session, project_id: int, module_type: str | None = None) -> list[dict]:
    """返回项目下、可选按用例类型过滤的模块树（含父子层级）。"""
    query = select(Module).where(Module.project_id == project_id)
    if module_type is not None:
        query = query.where(Module.module_type == module_type)
    modules = session.scalars(query.order_by(Module.id)).all()
    # 先建立索引再挂载父子关系，避免递归查询数据库。
    nodes = {module.id: _serialize_module(module) for module in modules}
    roots = []
    for module in modules:
        node = nodes[module.id]
        if module.parent_id and module.parent_id in nodes:
            nodes[module.parent_id]["children"].append(node)
        else:
            roots.append(node)
    return roots


def _begin_module_write(session: Session) -> None:
    """在 SQLite 中先取得写锁，再读取待变更目录树和校验名称。"""
    if session.get_bind().dialect.name == "sqlite":
        session.connection().exec_driver_sql("BEGIN IMMEDIATE")


def _lock_module_scope(session: Session, project_id: int, module_type: str) -> dict[str, Module]:
    """按稳定顺序锁定同项目同类型目录，返回校验所用的最新快照。"""
    query = (
        select(Module)
        .where(Module.project_id == project_id, Module.module_type == module_type)
        .order_by(Module.id)
        .execution_options(populate_existing=True)
    )
    if session.get_bind().dialect.name != "sqlite":
        # 等待行锁后重新读取快照，纳入持锁事务期间新增的同级目录。
        session.scalars(query.with_for_update()).all()
    return {
        module.id: module
        for module in session.scalars(query)
    }


def _find_same_name(
    modules: dict[str, Module], parent_id: str | None, name: str, *, exclude_id: str | None = None
) -> Module | None:
    """比较目标层的同级名称，两侧都用 Unicode 规则处理大小写。"""
    normalized = name.casefold()
    return next(
        (
            module for module in modules.values()
            if module.id != exclude_id
            and module.parent_id == parent_id
            and module.name.casefold() == normalized
        ),
        None,
    )


def create_module(session: Session, payload: TestModuleCreate) -> tuple[dict, bool]:
    """创建模块；同级同名模块已存在时返回 (已存在模块, False)。"""
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Module name is required")

    _begin_module_write(session)
    modules = _lock_module_scope(session, payload.project_id, payload.module_type)
    if payload.parent_id is not None and payload.parent_id not in modules:
        raise HTTPException(status_code=404, detail="Parent module not found")

    existing = _find_same_name(modules, payload.parent_id, name)
    if existing is not None:
        return _serialize_module(existing), False

    module = Module(
        id=f"module-{uuid4().hex[:12]}",
        name=name,
        parent_id=payload.parent_id,
        project_id=payload.project_id,
        module_type=payload.module_type,
    )
    session.add(module)
    session.commit()
    return _serialize_module(module), True


def _check_module_destination(module_id: str, parent_id: str | None, modules: dict[str, Module]) -> None:
    """在同项目、同类型目录中沿目标的祖先链检查环；根目录没有父节点。"""
    seen = {module_id}
    while parent_id is not None:
        if parent_id in seen:
            raise HTTPException(status_code=422, detail="不能移动到目录自身或其子目录")
        parent = modules.get(parent_id)
        if parent is None:
            raise HTTPException(status_code=404, detail="目标目录不存在或不在当前项目和用例类型下")
        seen.add(parent_id)
        parent_id = parent.parent_id


def _lock_scope_for_module(session: Session, module_id: str) -> tuple[Module, dict[str, Module]]:
    """在读取父子关系前序列化目录修改，返回源模块和校验所需的目录快照。"""
    _begin_module_write(session)
    module = session.get(Module, module_id)
    if module is None:
        raise HTTPException(status_code=404, detail="Module not found")
    modules = _lock_module_scope(session, module.project_id, module.module_type)
    current = modules.get(module_id)
    if current is None:
        raise HTTPException(status_code=404, detail="Module not found")
    return current, modules


def update_module(session: Session, module_id: str, payload: TestModuleUpdate) -> dict:
    """更新 module_id 的非省略字段，校验目标层级及同级重名后返回模块。"""
    fields = payload.model_fields_set
    if not fields:
        raise HTTPException(status_code=422, detail="没有要修改的目录字段")
    module, modules = _lock_scope_for_module(session, module_id)
    is_move = "parent_id" in fields
    if is_move:
        _check_module_destination(module_id, payload.parent_id, modules)

    parent_id = payload.parent_id if is_move else module.parent_id
    name = (payload.name or "").strip() if "name" in fields else module.name
    if not name:
        raise HTTPException(status_code=422, detail="Module name is required")
    duplicate = _find_same_name(modules, parent_id, name, exclude_id=module_id)
    if duplicate is not None:
        raise HTTPException(
            status_code=409,
            detail="同级模块名称已存在",
        )

    # 用例和子目录引用的是稳定的模块 ID，只更新这个模块的父关系。
    module.name = name
    module.parent_id = parent_id
    session.commit()
    return _serialize_module(module)


def delete_module(session: Session, module_id: str, *, delete_cases: bool = False) -> None:
    """删除模块及其子孙目录；仅在调用方明确指定时一并删除归属用例。"""
    # 删除前沿用移动的锁范围，防止已经移出的子目录仍被旧的子树快照删除。
    _lock_scope_for_module(session, module_id)

    module_ids = [module_id]
    index = 0
    # 广度优先收集所有子孙模块 id，随后从最深层开始删除。
    while index < len(module_ids):
        children = session.scalars(
            select(Module.id).where(Module.parent_id == module_ids[index])
        ).all()
        module_ids.extend(children)
        index += 1

    cases_in_subtree = TestCase.module_id.in_(module_ids)
    if delete_cases:
        # 先删用例再删目录；外键清理自动化详情和依赖引用，执行快照独立保留。
        session.execute(delete(TestCase).where(cases_in_subtree))
    elif session.scalar(select(TestCase.id).where(cases_in_subtree).limit(1)) is not None:
        raise HTTPException(
            status_code=409,
            detail="包含测试用例的模块不能删除",
        )

    for descendant_id in reversed(module_ids):
        session.delete(session.get(Module, descendant_id))
    # 用例删除与目录删除共用事务，任一步失败时整体回滚。
    session.commit()


def _serialize_module(module: Module) -> dict:
    """把模块转换为树节点字典。"""
    return {
        "id": module.id,
        "name": module.name,
        "parent_id": module.parent_id,
        "project_id": module.project_id,
        "module_type": module.module_type,
        "children": [],
    }


def serialize_case(test_case: TestCase) -> dict:
    """把用例（含 API/UI 详情）序列化为前端响应结构。"""
    result = {
        "id": test_case.id,
        "code": test_case.code,
        "title": test_case.title,
        "type": test_case.type,
        "module_id": test_case.module_id,
        "module_name": test_case.module.name,
        "priority": test_case.priority,
        "status": test_case.status,
        "author_id": test_case.author_id,
        "author_name": test_case.author.name,
        "requirement_id": test_case.requirement_id,
        "precondition": test_case.precondition,
        "test_steps": test_case.test_steps,
        "expected_result": test_case.expected_result,
        "iteration": test_case.iteration,
        "is_smoke": test_case.is_smoke,
        "created_at": test_case.created_at,
        "updated_at": test_case.updated_at,
        "api_details": None,
        "ui_details": None,
    }
    if test_case.api_details:
        result["api_details"] = {
            "url": test_case.api_details.url,
            "method": test_case.api_details.method,
            "expected_code": test_case.api_details.expected_code,
            "headers": test_case.api_details.headers,
            "query_params": test_case.api_details.query_params,
            "body_type": test_case.api_details.body_type,
            "body_content": test_case.api_details.body_content,
            "body_fields": test_case.api_details.body_fields,
            "request_body": test_case.api_details.request_body,
            "expected_response": test_case.api_details.expected_response,
            "assertions": test_case.api_details.assertions,
            "extracts": test_case.api_details.extracts,
        }
    if test_case.ui_details:
        result["ui_details"] = {
            "description": test_case.ui_details.description,
            "dependency_case_id": test_case.ui_details.dependency_case_id,
            "browser": test_case.ui_details.browser,
            "environment": test_case.ui_details.environment,
            "timeout_seconds": test_case.ui_details.timeout_seconds,
            "retry_count": test_case.ui_details.retry_count,
            "steps": test_case.ui_details.steps,
        }
    return result


def _case_query():
    # 列表序列化会访问作者和两类扩展详情，预加载可避免逐行查询。
    return select(TestCase).options(
        selectinload(TestCase.author),
        selectinload(TestCase.module),
        selectinload(TestCase.api_details),
        selectinload(TestCase.ui_details),
    )


def _distinct_case_values(
    session: Session,
    column: InstrumentedAttribute[str],
    case_type: str | None,
) -> list[str]:
    """查询某列去重后的非空取值，用于筛选下拉选项。"""
    query = select(column).where(column != "")
    if case_type:
        query = query.where(TestCase.type == case_type)
    return list(session.scalars(query.distinct().order_by(column)))


def get_filter_options(session: Session, *, case_type: str | None) -> dict:
    """返回当前用例类型可用的迭代与创建人筛选选项。"""
    creator_query = select(User.id, User.name).join(TestCase, TestCase.author_id == User.id)
    if case_type:
        creator_query = creator_query.where(TestCase.type == case_type)
    # 创建人按用户去重，避免同一用户创建多条用例时产生重复菜单项。
    creators = session.execute(
        creator_query.distinct().order_by(User.name, User.id)
    ).all()
    return {
        "iterations": _distinct_case_values(session, TestCase.iteration, case_type),
        "creators": [{"id": creator_id, "name": name} for creator_id, name in creators],
    }


def filtered_case_query(
    *,
    case_type: str | None,
    module_id: str | None,
    priority: str | None,
    status: str | None,
    author_id: int | None,
    keyword: str | None,
    iteration: str | None = None,
    is_smoke: bool | None = None,
):
    """按可选条件拼接用例查询；关键字命中编号/标题/接口地址。"""
    query = _case_query().outerjoin(ApiCaseDetails)
    if case_type:
        query = query.where(TestCase.type == case_type)
    if module_id:
        query = query.where(TestCase.module_id == module_id)
    if priority:
        query = query.where(TestCase.priority == priority)
    if status:
        query = query.where(TestCase.status == status)
    if author_id is not None:
        query = query.where(TestCase.author_id == author_id)
    if iteration:
        query = query.where(TestCase.iteration == iteration)
    if is_smoke is not None:
        query = query.where(TestCase.is_smoke == is_smoke)
    if keyword and keyword.strip():
        pattern = f"%{keyword.strip()}%"
        query = query.where(
            or_(
                TestCase.code.ilike(pattern),
                TestCase.title.ilike(pattern),
                ApiCaseDetails.url.ilike(pattern),
            )
        )

    return query


def list_cases(
    session: Session,
    *,
    case_type: str | None,
    module_id: str | None,
    priority: str | None,
    status: str | None,
    author_id: int | None,
    iteration: str | None,
    is_smoke: bool | None,
    keyword: str | None,
    page: int,
    page_size: int,
) -> dict:
    """分页查询用例列表并返回总数。"""
    query = filtered_case_query(
        case_type=case_type,
        module_id=module_id,
        priority=priority,
        status=status,
        author_id=author_id,
        iteration=iteration,
        is_smoke=is_smoke,
        keyword=keyword,
    )
    count_query = select(func.count()).select_from(query.order_by(None).subquery())
    total = session.scalar(count_query) or 0
    rows = session.scalars(
        query.order_by(TestCase.updated_at.desc(), TestCase.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "items": [serialize_case(row) for row in rows],
        "page": page,
        "page_size": page_size,
        "total": total,
    }


def add_case(session: Session, payload: TestCaseCreate) -> TestCase:
    """写入用例（仅 flush）；未指定编号时按类型前缀生成随机编号。"""
    # 此函数只 flush、不 commit，调用方可将单条创建组合进导入或 XMind 批量事务。
    if session.get(Module, payload.module_id) is None:
        raise HTTPException(status_code=404, detail="Module not found")
    if session.get(User, payload.author_id) is None:
        raise HTTPException(status_code=404, detail="Author not found")
    if payload.type == "ui" and payload.ui_details and payload.ui_details.dependency_case_id:
        dependency = session.get(TestCase, payload.ui_details.dependency_case_id)
        if dependency is None or dependency.type != "ui":
            raise HTTPException(status_code=422, detail="UI dependency case not found")

    prefix = {"functional": "FUN", "api": "API", "ui": "UI"}[payload.type]
    test_case = TestCase(
        code=payload.code or f"{prefix}-{uuid4().hex[:8].upper()}",
        title=payload.title,
        type=payload.type,
        module_id=payload.module_id,
        priority=payload.priority,
        status=payload.status,
        author_id=payload.author_id,
        requirement_id=payload.requirement_id,
        precondition=payload.precondition,
        test_steps=payload.test_steps,
        expected_result=payload.expected_result,
        iteration=payload.iteration,
        is_smoke=payload.is_smoke,
    )
    session.add(test_case)
    session.flush()
    if payload.api_details:
        test_case.api_details = ApiCaseDetails(**payload.api_details.model_dump())
    if payload.type == "ui":
        details = payload.ui_details or UiCaseDetails(steps=[])
        test_case.ui_details = (
            details
            if isinstance(details, UiCaseDetails)
            else UiCaseDetails(**details.model_dump(exclude_none=True))
        )
    return test_case


def as_current_user(
    payload: TestCaseCreate | TestCaseUpdate,
    user: User,
) -> TestCaseCreate | TestCaseUpdate:
    """把创建/编辑载荷的作者统一替换为当前登录用户，供所有导入入口复用。"""
    return payload.model_copy(update={"author_id": user.id})


def create_case(session: Session, payload: TestCaseCreate) -> dict:
    """创建用例并提交事务。"""
    test_case = add_case(session, payload)
    session.commit()
    return serialize_case(test_case)


def create_automation_case(
    session: Session, payload: TestCaseCreate, expected_type: str
) -> dict:
    """创建自动化用例；类型与端点不匹配时拒绝。"""
    if payload.type != expected_type:
        label = "API" if expected_type == "api" else "UI automation"
        raise HTTPException(status_code=422, detail=f"Only {label} cases are accepted")
    return create_case(session, payload)


def update_automation_case(
    session: Session,
    case_id: int,
    payload: TestCaseUpdate,
    expected_type: str,
) -> dict:
    """更新自动化用例；先校验用例类型与端点匹配。"""
    test_case = session.get(TestCase, case_id)
    if test_case is None:
        raise HTTPException(status_code=404, detail="Test case not found")
    if test_case.type != expected_type:
        label = "API" if expected_type == "api" else "UI automation"
        raise HTTPException(status_code=422, detail=f"Only {label} cases are accepted")
    return update_case(session, case_id, payload)


def bulk_update_cases(session: Session, payload: BulkTestCaseUpdate) -> dict:
    """校验所选用例和目标模块，一次提交白名单字段并返回处理条数。"""
    # 用不可编辑的业务编号定位，避免 SQLite 复用已删除记录的数字主键。
    case_codes = set(payload.case_codes)
    selection = (TestCase.code.in_(case_codes), TestCase.type == payload.case_type)
    selected = session.execute(
        select(TestCase.id, Module.project_id).join(TestCase.module).where(*selection)
    ).all()
    if len(selected) != len(case_codes):
        raise HTTPException(status_code=409, detail="部分用例已不存在或类型不匹配，请刷新后重新选择")

    changes = payload.changes.model_dump(exclude_unset=True)
    if "module_id" in changes:
        target = session.get(Module, changes["module_id"])
        if target is None or target.module_type != payload.case_type or any(
            item.project_id != target.project_id for item in selected
        ):
            raise HTTPException(status_code=422, detail="请选择同项目、同用例类型下的目标模块")
        # 提交时再次限制来源项目，避免预检后发生跨项目的并发移动。
        selection += (
            TestCase.module_id.in_(select(Module.id).where(Module.project_id == target.project_id)),
        )

    # 不使用单条覆盖式保存：仅更新选中列，保留创建人和各用例的自动化配置。
    try:
        result = session.execute(update(TestCase).where(*selection).values(**changes))
    except IntegrityError as error:
        session.rollback()
        raise HTTPException(status_code=409, detail="目录已发生变更，请刷新后重新选择") from error
    if result.rowcount != len(case_codes):
        session.rollback()
        raise HTTPException(status_code=409, detail="部分用例已发生变更，请刷新后重新选择")
    session.commit()
    return {"updated_count": len(case_codes)}


def update_case(session: Session, case_id: int, payload: TestCaseUpdate) -> dict:
    """更新用例公共字段与 API/UI 详情（仅更新显式提供的字段）。"""
    test_case = session.scalar(_case_query().where(TestCase.id == case_id))
    if test_case is None:
        raise HTTPException(status_code=404, detail="Test case not found")

    changes = payload.model_dump(exclude_unset=True, exclude={"api_details", "ui_details"})
    if "module_id" in changes and session.get(Module, changes["module_id"]) is None:
        raise HTTPException(status_code=404, detail="Module not found")
    if "author_id" in changes and session.get(User, changes["author_id"]) is None:
        raise HTTPException(status_code=404, detail="Author not found")
    for field, value in changes.items():
        setattr(test_case, field, value)

    if payload.api_details is not None:
        if test_case.type != "api" or test_case.api_details is None:
            raise HTTPException(status_code=422, detail="API details are only valid for API cases")
        for field, value in payload.api_details.model_dump(exclude_unset=True).items():
            setattr(test_case.api_details, field, value)
    if payload.ui_details is not None:
        if test_case.type != "ui":
            raise HTTPException(status_code=422, detail="UI details are only valid for UI cases")
        if payload.ui_details.dependency_case_id:
            dependency = session.get(TestCase, payload.ui_details.dependency_case_id)
            if dependency is None or dependency.type != "ui" or dependency.id == test_case.id:
                raise HTTPException(status_code=422, detail="UI dependency case not found")
        details = payload.ui_details.model_dump(exclude_none=True)
        if test_case.ui_details is None:
            test_case.ui_details = UiCaseDetails(**details)
        else:
            for field, value in details.items():
                setattr(test_case.ui_details, field, value)

    session.commit()
    return serialize_case(test_case)


def delete_case(session: Session, case_id: int) -> None:
    """删除用例，级联清理详情记录。"""
    test_case = session.get(TestCase, case_id)
    if test_case is None:
        raise HTTPException(status_code=404, detail="Test case not found")
    session.delete(test_case)
    session.commit()
