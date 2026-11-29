import { createRouter, createWebHashHistory } from 'vue-router'
import MainLayout from '@renderer/layouts/MainLayout.vue'

/**
 * 路由即导航：meta.title 用于面包屑 / 页面标题，meta.group 用于面包屑上级。
 * 使用 hash 模式，便于 file:// 打包后直接加载。
 */
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      path: '/',
      component: MainLayout,
      redirect: '/dashboard',
      children: [
        {
          path: 'dashboard',
          name: 'dashboard',
          component: () => import('@renderer/views/dashboard/index.vue'),
          meta: { title: '工作台', group: '概览' }
        },
        {
          path: 'resources',
          name: 'resources',
          component: () => import('@renderer/views/resources/index.vue'),
          meta: { title: '资源管理', group: '业务' }
        },
        {
          path: 'models',
          name: 'models',
          component: () => import('@renderer/views/models/index.vue'),
          meta: { title: '模型列表', group: '3D 模型管理' }
        },
        {
          path: 'models/config',
          name: 'model-config',
          component: () => import('@renderer/views/models/config.vue'),
          meta: { title: '配置管理', group: '3D 模型管理' }
        },
        {
          path: 'models/lab/:id',
          name: 'model-lab',
          component: () => import('@renderer/views/models/lab.vue'),
          meta: { title: '实验台', group: '3D 模型管理' }
        },
        {
          path: 'models/edit/:id',
          name: 'model-edit',
          component: () => import('@renderer/views/models/edit.vue'),
          meta: { title: '动作精修', group: '3D 模型管理' }
        },
        {
          path: 'workflow',
          name: 'workflow',
          component: () => import('@renderer/views/workflow/index.vue'),
          meta: { title: '流程列表', group: '工作流管理' }
        },
        {
          path: 'spine',
          name: 'spine',
          component: () => import('@renderer/views/spine/index.vue'),
          meta: { title: 'Spine 预览器', group: '骨骼动画' }
        },
        {
          path: 'game-dev/flows',
          name: 'game-dev-flows',
          component: () => import('@renderer/views/gamedev/flows.vue'),
          meta: { title: '开发流程管理', group: '游戏开发' }
        },
        {
          path: 'game-dev/flows/:id',
          name: 'game-dev-flow-editor',
          component: () => import('@renderer/views/gamedev/editor.vue'),
          meta: { title: '流程编辑器', group: '游戏开发' }
        },
        {
          path: 'local-models',
          redirect: '/local-models/xiaomi-ocr'
        },
        {
          path: 'local-models/xiaomi-ocr',
          name: 'local-model-xiaomi-ocr',
          component: () => import('@renderer/views/local-models/xiaomi-ocr.vue'),
          meta: { title: 'Xiaomi-OCR', group: '本地大模型' }
        },
        {
          path: 'agents',
          redirect: '/agents/dsh'
        },        {
          path: 'agents/dsh',
          name: 'agent-dsh',
          component: () => import('@renderer/views/agents/index.vue'),
          meta: { title: 'DeepSeek Harness', group: 'Agent 管理' }
        },
        {
          path: 'agents/codex',
          name: 'agent-codex',
          component: () => import('@renderer/views/agents/index.vue'),
          meta: { title: 'Codex', group: 'Agent 管理' }
        },
        {
          path: 'agents/claude',
          name: 'agent-claude',
          component: () => import('@renderer/views/agents/index.vue'),
          meta: { title: 'Claude Code', group: 'Agent 管理' }
        },
        {
          path: 'agents/opencode',
          name: 'agent-opencode',
          component: () => import('@renderer/views/agents/index.vue'),
          meta: { title: 'OpenCode', group: 'Agent 管理' }
        },
        {
          path: 'agents/zcode',
          name: 'agent-zcode',
          component: () => import('@renderer/views/agents/index.vue'),
          meta: { title: 'ZCode', group: 'Agent 管理' }
        },
        {
          path: 'spine/workbench',
          name: 'spine-workbench',
          component: () => import('@renderer/views/spine/workbench.vue'),
          meta: { title: '美术工作台', group: '骨骼动画' }
        },
        {
          path: 'media',
          name: 'media',
          component: () => import('@renderer/views/media/index.vue'),
          meta: { title: '媒体库', group: '工作流管理' }
        },
        {
          path: 'workflow/run',
          name: 'workflow-run',
          component: () => import('@renderer/views/workflow/run.vue'),
          meta: { title: '执行流程', group: '工作流管理' }
        },
        {
          path: 'settings',
          name: 'settings',
          component: () => import('@renderer/views/settings/index.vue'),
          meta: { title: '系统设置', group: '系统' }
        }
      ]
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: () => import('@renderer/views/not-found.vue'),
      meta: { title: '页面不存在' }
    }
  ]
})

router.afterEach((to) => {
  const title = (to.meta?.title as string) ?? ''
  document.title = title ? `${title} · 穷哥们的工具箱` : '穷哥们的工具箱'
})

/**
 * 懒加载页面用的是带 hash 的 chunk 文件名：重新构建后旧文件就被删了，
 * 已经打开着的窗口再点菜单会「Failed to fetch dynamically imported module」，右侧页面切不过去。
 * 这里遇到这种错误整页重载一次即可自愈；15 秒内只重载一次，避免 chunk 真的缺失时无限刷新。
 */
const CHUNK_RELOAD_KEY = 'app:chunk-reload-at'
router.onError((error) => {
  const message = String((error as Error)?.message ?? error)
  if (!/dynamically imported module|Importing a module script failed/i.test(message)) return
  const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? 0)
  if (Date.now() - last < 15_000) return
  sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
  window.location.reload()
})

export default router
