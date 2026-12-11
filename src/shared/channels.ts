/** IPC 通道名集中管理：renderer / preload / main 三处共用，避免手写字符串。 */
export const IPC = {
  settings: {
    get: 'settings:get',
    save: 'settings:save',
    reset: 'settings:reset',
    export: 'settings:export',
    import: 'settings:import'
  },
  system: {
    info: 'system:info',
    openPath: 'system:open-path',
    pickDirectory: 'system:pick-directory',
    pickModelDirectory: 'system:pick-model-directory',
    cacheSize: 'system:cache-size',
    clearCache: 'system:clear-cache',
    backupNow: 'system:backup-now',
    checkUpdate: 'system:check-update'
  },
  window: {
    minimize: 'window:minimize',
    toggleMaximize: 'window:toggle-maximize',
    close: 'window:close',
    isMaximized: 'window:is-maximized',
    setTitlebar: 'window:set-titlebar',
    toggleFullscreen: 'window:toggle-fullscreen',
    isFullscreen: 'window:is-fullscreen'
  },
  resource: {
    list: 'resource:list',
    summary: 'resource:summary',
    create: 'resource:create',
    update: 'resource:update',
    remove: 'resource:remove',
    categories: 'resource:categories'
  },
  model: {
    list: 'model:list',
    summary: 'model:summary',
    import: 'model:import',
    update: 'model:update',
    remove: 'model:remove',
    reveal: 'model:reveal',
    read: 'model:read',
    saveGroup: 'model:save-group',
    removeGroup: 'model:remove-group',
    saveAction: 'model:save-action',
    removeAction: 'model:remove-action',
    setPartNote: 'model:set-part-note',
    pickActionFiles: 'model:pick-action-files',
    saveBindPose: 'model:save-bind-pose',
    exportGroup: 'model:export-group'
  },
  modelConfig: {
    get: 'model-config:get',
    save: 'model-config:save',
    pickDir: 'model-config:pick-dir',
    test: 'model-config:test'
  },
  /** 本地大模型（Xiaomi-OCR 等）：配置 + 调用内置 Python 后端 */
  localModel: {
    config: 'local-model:config',
    saveConfig: 'local-model:save-config',
    pickModelDir: 'local-model:pick-model-dir',
    pickImage: 'local-model:pick-image',
    status: 'local-model:status',
    load: 'local-model:load',
    unload: 'local-model:unload',
    fillFiles: 'local-model:fill-files',
    infer: 'local-model:infer'
  },
  python: {
    status: 'python:status',
    runtime: 'python:runtime',
    restart: 'python:restart'
  },
  webhook: {
    status: 'webhook:status',
    start: 'webhook:start',
    stop: 'webhook:stop',
    events: 'webhook:events',
    hit: 'webhook:hit'
  },
  llm: {
    config: 'llm:config',
    saveConfig: 'llm:save-config',
    chat: 'llm:chat'
  },
  ai: {
    assist: 'ai:assist'
  },
  customNodes: {
    list: 'custom-nodes:list',
    save: 'custom-nodes:save',
    remove: 'custom-nodes:remove'
  },
  gameDev: {
    flows: 'game-dev:flows',
    saveFlow: 'game-dev:save-flow',
    flowHistory: 'game-dev:flow-history',
    restoreFlowVersion: 'game-dev:restore-flow-version',
    removeFlow: 'game-dev:remove-flow',
    tasks: 'game-dev:tasks',
    dispatchTask: 'game-dev:dispatch-task',
    taskStatus: 'game-dev:task-status',
    removeTask: 'game-dev:remove-task',
    httpRequest: 'game-dev:http-request',
    comfyRun: 'game-dev:comfy-run',
    pickImage: 'game-dev:pick-image',
    resolveImage: 'game-dev:resolve-image',
    saveImage: 'game-dev:save-image',
    pickFiles: 'game-dev:pick-files',
    copyFiles: 'game-dev:copy-files',
    pickVideo: 'game-dev:pick-video',
    resolveVideo: 'game-dev:resolve-video',
    saveVideo: 'game-dev:save-video',
    saveVideoTo: 'game-dev:save-video-to',
    ffmpegStatus: 'game-dev:ffmpeg-status',
    extractFrames: 'game-dev:extract-frames',
    saveImageTo: 'game-dev:save-image-to',
    saveTextTo: 'game-dev:save-text-to',
    listImages: 'game-dev:list-images',
    pickPreviewFile: 'game-dev:pick-preview-file',
    readPreviewFile: 'game-dev:read-preview-file'
  },
  agent: {
    list: 'agent:list',
    runTask: 'agent:run-task',
    dshCliStatus: 'agent:dsh-cli-status',
    saveDshApiKey: 'agent:save-dsh-key',
    pushDshChat: 'agent:push-dsh-chat',
    openDir: 'agent:open-dir',
    launch: 'agent:launch',
    settings: 'agent:settings',
    saveSettings: 'agent:save-settings',
    previewCommand: 'agent:preview-command',
    skills: 'agent:skills'
  },
  spineWorkbench: {
    status: 'spine-workbench:status',
    start: 'spine-workbench:start',
    stop: 'spine-workbench:stop',
    open: 'spine-workbench:open'
  },
  media: {
    list: 'media:list',
    sync: 'media:sync',
    remove: 'media:remove',
    removeMany: 'media:remove-many',
    batches: 'media:batches',
    removeBatch: 'media:remove-batch'
  },
  comfy: {
    uploadPath: 'comfy:upload-path',
    uploadUrl: 'comfy:upload-url',
    status: 'comfy:status',
    workflows: 'comfy:workflows',
    parse: 'comfy:parse',
    upload: 'comfy:upload-workflow',
    remove: 'comfy:remove-workflow',
    run: 'comfy:run',
    jobs: 'comfy:jobs',
    job: 'comfy:job',
    cancel: 'comfy:cancel',
    uploadImage: 'comfy:upload-image',
    uploadOutput: 'comfy:upload-output',
    outputFiles: 'comfy:output-files',
    psdLayers: 'comfy:psd-layers',
    psdLayerImage: 'comfy:psd-layer-image',
    output: 'comfy:output',
    open: 'comfy:open'
  }
} as const
