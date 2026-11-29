<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ArrowDown,
  ArrowRight,
  Film,
  Box,
  Collection,
  Connection,
  Cpu,
  DataBoard,
  FolderOpened,
  Grid,
  MagicStick,
  Setting
} from '@element-plus/icons-vue'
import { useAppStore } from '@renderer/stores/app'

/**
 * 侧边栏导航：一维菜单 + 可展开的二级菜单。
 * 新增模块只需在 navItems 里加一项，并在 router 中配置同名 path。
 */

interface NavChild {
  path: string
  title: string
}

interface NavItem {
  path: string
  title: string
  icon: unknown
  children?: NavChild[]
}

const navItems: NavItem[] = [
  { path: '/dashboard', title: '工作台', icon: DataBoard },
  { path: '/resources', title: '资源管理', icon: Box },
  {
    path: '/models',
    title: '3D 模型管理',
    icon: Collection,
    children: [
      { path: '/models', title: '模型列表' },
      { path: '/models/config', title: '配置管理' }
    ]
  },
  {
    path: '/game-dev',
    title: '游戏开发',
    icon: Grid,
    children: [{ path: '/game-dev/flows', title: '开发流程管理' }]
  },
  {
    path: '/agents',
    title: 'Agent 管理',
    icon: Cpu,
    children: [
      { path: '/agents/dsh', title: 'DeepSeek Harness' },
      { path: '/agents/codex', title: 'Codex' },
      { path: '/agents/claude', title: 'Claude Code' },
      { path: '/agents/opencode', title: 'OpenCode' },
      { path: '/agents/zcode', title: 'ZCode' }
    ]
  },
  {
    path: '/spine',
    title: '骨骼动画',
    icon: Film,
    children: [
      { path: '/spine', title: 'Spine 预览器' },
      { path: '/spine/workbench', title: '美术工作台' }
    ]
  },
  {
    path: '/local-models',
    title: '本地大模型',
    icon: MagicStick,
    children: [{ path: '/local-models/xiaomi-ocr', title: 'Xiaomi-OCR' }]
  },
  {
    path: '/workflow',
    title: '工作流管理',
    icon: Connection,
    children: [
      { path: '/workflow', title: '流程列表' },
      { path: '/workflow/run', title: '执行流程' },
      { path: '/media', title: '媒体库' }
    ]
  },
  { path: '/settings', title: '系统设置', icon: Setting }
]

const appStore = useAppStore()
const route = useRoute()
const router = useRouter()

const collapsed = computed(() => appStore.sidebarCollapsed)
const activePath = computed(() => route.path)
const expanded = ref<string[]>(['/models', '/workflow', '/spine', '/agents', '/game-dev', '/local-models'])

function isActive(path: string): boolean {
  return activePath.value === path || activePath.value.startsWith(`${path}/`)
}

function toggleGroup(item: NavItem): void {
  expanded.value = expanded.value.includes(item.path)
    ? expanded.value.filter((value) => value !== item.path)
    : [...expanded.value, item.path]
}

function groupOpen(item: NavItem): boolean {
  return expanded.value.includes(item.path)
}

function navigate(path: string): void {
  if (activePath.value !== path) void router.push(path)
}

/**
 * 一级菜单带二级时：点标题 = 展开并进第一个二级页（点了就要切页面），
 * 收起/展开交给右侧小箭头，避免「点了没反应」。
 */
function handleItemClick(item: NavItem): void {
  if (!item.children?.length) {
    navigate(item.path)
    return
  }
  if (!expanded.value.includes(item.path)) {
    expanded.value = [...expanded.value, item.path]
  }
  const first = item.children[0]
  if (first) navigate(first.path)
}

watch(
  activePath,
  (path) => {
    const matched = navItems.find(
      (item) =>
        item.children?.length &&
        (path === item.path || item.children.some((child) => path.startsWith(child.path)))
    )
    if (matched && !expanded.value.includes(matched.path)) {
      expanded.value = [...expanded.value, matched.path]
    }
  },
  { immediate: true }
)
</script>

<template>
  <aside class="sidebar" :class="{ 'is-collapsed': collapsed }">
    <nav class="sidebar__nav">
      <template v-for="item in navItems" :key="item.path">
        <div
          class="nav-item"
          :class="{
            'is-active': isActive(item.path) && !item.children,
            'is-section-active': Boolean(item.children?.length) && isActive(item.path)
          }"
          @click="handleItemClick(item)"
        >
          <el-icon class="nav-item__icon"><component :is="item.icon" /></el-icon>
          <span v-if="!collapsed" class="nav-item__title">{{ item.title }}</span>
          <button
            v-if="!collapsed && item.children?.length"
            class="nav-item__arrow"
            type="button"
            :title="groupOpen(item) ? '收起' : '展开'"
            @click.stop="toggleGroup(item)"
          >
            <el-icon><component :is="groupOpen(item) ? ArrowDown : ArrowRight" /></el-icon>
          </button>
        </div>
        <template v-if="item.children?.length && !collapsed && groupOpen(item)">
          <div
            v-for="child in item.children"
            :key="child.path"
            class="nav-sub"
            :class="{ 'is-active': activePath === child.path }"
            @click="navigate(child.path)"
          >
            <span class="nav-sub__dot" />
            <span class="nav-sub__title">{{ child.title }}</span>
          </div>
        </template>
      </template>
    </nav>

    <div class="sidebar__meta" :class="{ 'is-collapsed': collapsed }">
      <span class="sidebar__version">v{{ appStore.systemInfo?.appVersion ?? '1.0.0' }}</span>
      <span v-if="!collapsed" class="sidebar__meta-text">
        Python {{ appStore.pythonStatus?.version || '未就绪' }}
      </span>
    </div>
  </aside>
</template>

<style scoped>
.sidebar {
  width: var(--sidebar-width);
  flex: none;
  display: flex;
  flex-direction: column;
  background: var(--sidebar-bg);
  border-right: 1px solid var(--border-color);
  transition: width var(--dur-base) ease;
  overflow: hidden;
}

.sidebar.is-collapsed {
  width: 72px;
}

.sidebar__nav {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 10px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 40px;
  padding: 0 12px;
  border-radius: var(--radius-md);
  color: var(--sidebar-text);
  cursor: pointer;
  transition: background var(--dur-fast) linear, color var(--dur-fast) linear;
}

.nav-item:hover {
  background: var(--sidebar-hover);
  color: var(--sidebar-text-active);
}

.nav-item.is-active {
  background: var(--sidebar-active);
  color: var(--sidebar-text-active);
}

/* 当前页在某个二级菜单下时，父级只提亮文字，避免和选中项抢视觉 */
.nav-item.is-section-active {
  color: var(--sidebar-text-active);
}

.nav-item__icon {
  font-size: 16px;
  flex: none;
}

.nav-item__title {
  flex: 1;
  font-size: 13px;
  white-space: nowrap;
}

.nav-item__arrow {
  flex: none;
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font-size: 11px;
  opacity: 0.55;
  cursor: pointer;
  transition: background var(--dur-fast) linear, opacity var(--dur-fast) linear;
}

.nav-item__arrow:hover {
  opacity: 1;
  background: color-mix(in srgb, currentColor 14%, transparent);
}

.nav-sub {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  margin-left: 14px;
  padding: 0 12px;
  border-radius: var(--radius-sm);
  color: var(--sidebar-text);
  font-size: 12.5px;
  cursor: pointer;
  transition: background var(--dur-fast) linear, color var(--dur-fast) linear;
}

.nav-sub:hover {
  background: var(--sidebar-hover);
  color: var(--sidebar-text-active);
}

.nav-sub.is-active {
  background: var(--sidebar-active);
  color: var(--sidebar-text-active);
}

.nav-sub__dot {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.6;
}

.sidebar__meta {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 18px;
  border-top: 1px solid var(--sidebar-border);
  color: var(--sidebar-text);
  font-size: 11.5px;
}

.sidebar__meta.is-collapsed {
  justify-content: center;
  padding: 12px 0;
}

.sidebar__version {
  font-family: var(--font-mono);
}
</style>
