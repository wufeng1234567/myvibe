/**
 * 通用多维紧凑弹出式筛选栏（FacetFilterBar）纯类型契约：
 * 零业务耦合，可直接复用于任意 Vue 3 侧边栏列表、文件工作台或后台表格工具栏。
 */

export interface FacetScopeItem {
  /** 范围唯一值（如 'all' | 'managed' | 'linked'） */
  value: string;
  /** 短标签文案（建议 2~4 字） */
  label: string;
  /** 可选实时计数 */
  count?: number;
  /** 语义强调色（如异常断链使用 danger） */
  tone?: "default" | "danger";
}

export interface FacetOptionItem {
  /** 筛选项值（如 'pdf' | 'word' | 目录标识） */
  value: string;
  /** 显示名称 */
  label: string;
  /** 二级辅助说明（如完整路径前缀） */
  hint?: string;
  /** 当前匹配数量 */
  count?: number;
  /** 可选分组标题（如「本地托管」vs「外部目录」） */
  group?: string;
}

export interface FacetDimension {
  /** 维度键名（如 'format' | 'folder'） */
  key: string;
  /** 未选中时的按钮短标题（如 '格式' | '目录'） */
  label: string;
  /** 是否允许多选（默认 true） */
  multiple?: boolean;
  /** 选项较多时是否展示浮层内搜索框 */
  searchable?: boolean;
  /** 搜索占位提示 */
  searchPlaceholder?: string;
  /** 候选项列表 */
  options: FacetOptionItem[];
}

/** 各维度激活值字典：`{ format: ['pdf', 'word'], folder: ['...'] }` */
export type ActiveFacetValues = Record<string, string[]>;
