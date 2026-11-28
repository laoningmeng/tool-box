<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { FullScreen, RefreshRight } from '@element-plus/icons-vue'

/** 骨骼动画 · Spine 预览器：内嵌单文件版查看器（换装 / 32 个骨骼动画 / 搭配码 / 截图） */
const reloadKey = ref(0)
const immersive = ref(false)

const viewerSrc = computed(() => {
  const base = new URL('./spine/SpineViewer.html', window.location.href).href
  // reloadKey 参与 querystring，确保点「重新加载」真的重新载入 iframe
  return `${base}?r=${reloadKey.value}`
})

function reloadViewer(): void {
  reloadKey.value += 1
}

function toggleImmersive(): void {
  immersive.value = !immersive.value
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && immersive.value) {
    immersive.value = false
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="app-page spine-page" :class="{ 'is-immersive': immersive }">
    <header class="page-head">
      <div>
        <h1 class="page-title">Spine 预览器</h1>
        <p class="page-desc">
          Mini Fantasy Characters 的换装与骨骼动画预览：404 件装备 / 41 根骨骼 / 32 个动作。
          舞台拖拽平移、滚轮缩放、双击复位；右侧切换「换装 / 动画 / 信息」；先点一下画布再用快捷键（空格播放 · ←→ 换动作 · R 随机 · F 适应 · B 骨骼 · 1~5 分类）。
        </p>
      </div>
      <div class="page-actions">
        <el-button :icon="RefreshRight" @click="reloadViewer">重新加载</el-button>
        <el-button :icon="FullScreen" @click="toggleImmersive">
          {{ immersive ? '退出全屏' : '全屏预览' }}
        </el-button>
      </div>
    </header>

    <button v-if="immersive" type="button" class="immersive-exit" @click="immersive = false">
      退出全屏（Esc）
    </button>

    <section class="panel spine-panel">
      <iframe :key="reloadKey" :src="viewerSrc" class="spine-frame" title="Spine 预览器" allow="fullscreen" />
    </section>
  </div>
</template>

<style scoped>
.spine-page {
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.spine-panel {
  flex: 1;
  min-height: 0;
  background: #0b1220;
}

.spine-frame {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 0;
  border: 0;
  background: #0b1220;
}

/* 全屏预览：把页面钉满窗口，只留查看器 */
.spine-page.is-immersive {
  position: fixed;
  top: var(--titlebar-height);
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 60;
  height: auto;
  padding: 0;
  gap: 0;
  background: #0b1220;
}

.immersive-exit {
  position: fixed;
  top: calc(var(--titlebar-height) + 12px);
  right: 18px;
  z-index: 62;
  padding: 7px 14px;
  border: 1px solid rgba(148, 163, 184, 0.35);
  border-radius: 999px;
  background: rgba(11, 18, 32, 0.78);
  color: #e2e8f0;
  font-size: 12px;
  cursor: pointer;
  backdrop-filter: blur(6px);
}

.immersive-exit:hover {
  border-color: var(--accent);
  color: #fff;
}

.spine-page.is-immersive .page-head {
  display: none;
}

.spine-page.is-immersive .spine-panel {
  border: 0;
  border-radius: 0;
  box-shadow: none;
}

.spine-page.is-immersive .spine-frame {
  height: 100%;
}
</style>
