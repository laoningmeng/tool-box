import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '../shared/channels'
import type {
  ActionAssetFile,
  ApiKeyTestResult,
  AppSettings,
  AppSystemInfo,
  BackupResult,
  BridgeApi,
  ComfyJob,
  ComfyOutputData,
  ComfyParseResult,
  ComfyRunRequest,
  ComfyStatus,
  ComfyWorkflow,
  LocalModelConfigPatch,
  LocalModelConfigStored,
  LocalModelFillResult,
  LocalModelImagePickResult,
  ModelAction,
  ModelActionInput,
  AgentInfo,
  AgentCommandPreview,
  AgentLaunchResult,
  AgentRunResult,
  AgentRunSettings,
  AgentSkillsSummary,
  DshCliStatus,
  AgentTask,
  AgentTaskInput,
  AgentTaskStatus,
  AgentRunInput,
  AiAssistInput,
  AiAssistResult,
  CustomFlowNode,
  CustomNodeInput,
  GameFlow,
  GameComfyRunInput,
  GameComfyRunResult,
  GameImagePickResult,
  GameImageResolveInput,
  GameImageResolveResult,
  GameImageSaveInput,
  GameImageSaveResult,
  GameFilePickResult,
  GameFileCopyInput,
  GameFileCopyResult,
  GameVideoPickResult,
  GameVideoResolveInput,
  GameVideoResolveResult,
  GameVideoSaveInput,
  GameVideoSaveToInput,
  GameVideoSaveToResult,
  GameFfmpegStatus,
  GameFramesInput,
  GameFramesResult,
  GameFlowFile,
  GameImageSaveToInput,
  GameImageSaveToResult,
  GamePreviewPickResult,
  GamePreviewReadResult,
  GameTextSaveInput,
  GameTextSaveResult,
  GameVideoSaveResult,
  GameHttpRequestInput,
  LlmChatInput,
  LlmChatResult,
  LlmConfigInput,
  LlmConfigView,
  WebhookEvent,
  WebhookStatus,
  GameHttpResponse,
  ComfyOutputFileList,
  PsdLayerImage,
  PsdLayerSheet,
  SpineWorkbenchStatus,
  MediaBatch,
  MediaItem,
  MediaSyncResult,
  ModelBonePose,
  ModelAsset,
  ModelConfigPatch,
  ModelConfigView,
  ModelExportResult,
  ModelImportResult,
  ModelInput,
  ModelPartGroup,
  ModelQuery,
  ModelSummary,
  PagedResult,
  PythonRuntimeInfo,
  PythonStatus,
  ResourceInput,
  ResourceItem,
  ResourceQuery,
  ResourceSummary,
  UpdateCheckResult,
  WorkflowCategory,
  XiaomiOcrInferInput,
  XiaomiOcrInferResult,
  XiaomiOcrStatus
} from '../shared/types'

/**
 * 渲染层唯一入口：只暴露明确的方法，不暴露 ipcRenderer / node API。
 */

const api: BridgeApi = {
  settings: {
    get: (): Promise<AppSettings> => ipcRenderer.invoke(IPC.settings.get),
    save: (patch: Partial<AppSettings>): Promise<AppSettings> =>
      ipcRenderer.invoke(IPC.settings.save, patch),
    reset: (): Promise<AppSettings> => ipcRenderer.invoke(IPC.settings.reset),
    export: (): Promise<{ ok: boolean; file?: string; canceled?: boolean }> =>
      ipcRenderer.invoke(IPC.settings.export),
    import: (): Promise<{ ok: boolean; canceled?: boolean; settings?: AppSettings }> =>
      ipcRenderer.invoke(IPC.settings.import)
  },
  system: {
    info: (): Promise<AppSystemInfo> => ipcRenderer.invoke(IPC.system.info),
    openPath: (target: 'userData' | 'logs' | 'data' | 'models'): Promise<void> =>
      ipcRenderer.invoke(IPC.system.openPath, target),
    pickDirectory: (): Promise<string | null> => ipcRenderer.invoke(IPC.system.pickDirectory),
    pickModelDirectory: (): Promise<string | null> =>
      ipcRenderer.invoke(IPC.system.pickModelDirectory),
    cacheSize: (): Promise<number> => ipcRenderer.invoke(IPC.system.cacheSize),
    clearCache: (): Promise<number> => ipcRenderer.invoke(IPC.system.clearCache),
    backupNow: (): Promise<BackupResult> => ipcRenderer.invoke(IPC.system.backupNow),
    checkUpdate: (): Promise<UpdateCheckResult> => ipcRenderer.invoke(IPC.system.checkUpdate)
  },
  window: {
    minimize: (): void => ipcRenderer.send(IPC.window.minimize),
    toggleMaximize: (): void => ipcRenderer.send(IPC.window.toggleMaximize),
    close: (): void => ipcRenderer.send(IPC.window.close),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke(IPC.window.isMaximized),
    toggleFullscreen: (): Promise<boolean> => ipcRenderer.invoke(IPC.window.toggleFullscreen),
    isFullscreen: (): Promise<boolean> => ipcRenderer.invoke(IPC.window.isFullscreen),
    setTitlebar: (options: { color: string; symbolColor: string }): void =>
      ipcRenderer.send(IPC.window.setTitlebar, options)
  },
  resource: {
    list: (query: ResourceQuery): Promise<PagedResult<ResourceItem>> =>
      ipcRenderer.invoke(IPC.resource.list, query),
    summary: (): Promise<ResourceSummary> => ipcRenderer.invoke(IPC.resource.summary),
    create: (input: ResourceInput): Promise<ResourceItem> =>
      ipcRenderer.invoke(IPC.resource.create, input),
    update: (id: string, input: Partial<ResourceInput>): Promise<ResourceItem> =>
      ipcRenderer.invoke(IPC.resource.update, id, input),
    remove: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC.resource.remove, id),
    categories: (): Promise<string[]> => ipcRenderer.invoke(IPC.resource.categories)
  },
  model: {
    list: (query?: ModelQuery): Promise<ModelAsset[]> => ipcRenderer.invoke(IPC.model.list, query),
    summary: (): Promise<ModelSummary> => ipcRenderer.invoke(IPC.model.summary),
    import: (paths?: string[]): Promise<ModelImportResult> =>
      ipcRenderer.invoke(IPC.model.import, paths),
    update: (id: string, input: ModelInput): Promise<ModelAsset> =>
      ipcRenderer.invoke(IPC.model.update, id, input),
    remove: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC.model.remove, id),
    readFile: (id: string): Promise<Uint8Array> => ipcRenderer.invoke(IPC.model.read, id),
    reveal: (id: string): Promise<void> => ipcRenderer.invoke(IPC.model.reveal, id),
    saveGroup: (modelId: string, name: string, partKeys: string[]): Promise<ModelPartGroup> =>
      ipcRenderer.invoke(IPC.model.saveGroup, modelId, name, partKeys),
    removeGroup: (modelId: string, groupId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke(IPC.model.removeGroup, modelId, groupId),
    saveAction: (modelId: string, input: ModelActionInput): Promise<ModelAction> =>
      ipcRenderer.invoke(IPC.model.saveAction, modelId, input),
    removeAction: (modelId: string, actionId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke(IPC.model.removeAction, modelId, actionId),
    setPartNote: (modelId: string, partKey: string, note: string): Promise<Record<string, string>> =>
      ipcRenderer.invoke(IPC.model.setPartNote, modelId, partKey, note),
    pickActionFiles: (): Promise<ActionAssetFile[]> => ipcRenderer.invoke(IPC.model.pickActionFiles),
    saveBindPose: (modelId: string, pose: ModelBonePose[] | null): Promise<ModelAsset> =>
      ipcRenderer.invoke(IPC.model.saveBindPose, modelId, pose),
    exportGroup: (payload: {
      modelId: string
      name: string
      bytes: Uint8Array
      targetPath?: string
    }): Promise<ModelExportResult> => ipcRenderer.invoke(IPC.model.exportGroup, payload)
  },
  modelConfig: {
    get: (): Promise<ModelConfigView> => ipcRenderer.invoke(IPC.modelConfig.get),
    save: (patch: ModelConfigPatch): Promise<ModelConfigView> =>
      ipcRenderer.invoke(IPC.modelConfig.save, patch),
    pickImportDir: (): Promise<string | null> => ipcRenderer.invoke(IPC.modelConfig.pickDir),
    test: (tool: 'tripo' | 'meshy', apiKey?: string): Promise<ApiKeyTestResult> =>
      ipcRenderer.invoke(IPC.modelConfig.test, tool, apiKey)
  },
  localModel: {
    config: (): Promise<LocalModelConfigStored> => ipcRenderer.invoke(IPC.localModel.config),
    saveConfig: (patch: LocalModelConfigPatch): Promise<LocalModelConfigStored> =>
      ipcRenderer.invoke(IPC.localModel.saveConfig, patch),
    pickModelDir: (): Promise<string | null> => ipcRenderer.invoke(IPC.localModel.pickModelDir),
    pickImage: (): Promise<LocalModelImagePickResult> => ipcRenderer.invoke(IPC.localModel.pickImage),
    status: (deep?: boolean): Promise<XiaomiOcrStatus> =>
      ipcRenderer.invoke(IPC.localModel.status, deep),
    load: (): Promise<XiaomiOcrStatus> => ipcRenderer.invoke(IPC.localModel.load),
    unload: (): Promise<XiaomiOcrStatus> => ipcRenderer.invoke(IPC.localModel.unload),
    fillFiles: (): Promise<LocalModelFillResult> => ipcRenderer.invoke(IPC.localModel.fillFiles),
    infer: (input: XiaomiOcrInferInput): Promise<XiaomiOcrInferResult> =>
      ipcRenderer.invoke(IPC.localModel.infer, input)
  },
  python: {
    status: (): Promise<PythonStatus> => ipcRenderer.invoke(IPC.python.status),
    runtime: (): Promise<PythonRuntimeInfo> => ipcRenderer.invoke(IPC.python.runtime),
    restart: (): Promise<PythonRuntimeInfo> => ipcRenderer.invoke(IPC.python.restart)
  },
  comfy: {
    status: (): Promise<ComfyStatus> => ipcRenderer.invoke(IPC.comfy.status),
    workflows: (category?: WorkflowCategory): Promise<ComfyWorkflow[]> =>
      ipcRenderer.invoke(IPC.comfy.workflows, category),
    parseFile: (filePath?: string): Promise<ComfyParseResult> =>
      ipcRenderer.invoke(IPC.comfy.parse, filePath),
    uploadWorkflow: (payload: Parameters<BridgeApi['comfy']['uploadWorkflow']>[0]): Promise<ComfyWorkflow> =>
      ipcRenderer.invoke(IPC.comfy.upload, payload),
    removeWorkflow: (id: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke(IPC.comfy.remove, id),
    run: (request: ComfyRunRequest): Promise<{ jobId: string }> =>
      ipcRenderer.invoke(IPC.comfy.run, request),
    jobs: (category?: WorkflowCategory): Promise<ComfyJob[]> =>
      ipcRenderer.invoke(IPC.comfy.jobs, category),
    job: (jobId: string): Promise<ComfyJob | null> => ipcRenderer.invoke(IPC.comfy.job, jobId),
    cancel: (jobId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC.comfy.cancel, jobId),
    uploadImage: (): Promise<{ ok: boolean; canceled?: boolean; name?: string }> =>
      ipcRenderer.invoke(IPC.comfy.uploadImage),
    uploadOutput: (filename: string, subfolder: string): Promise<{ ok: boolean; name?: string }> =>
      ipcRenderer.invoke(IPC.comfy.uploadOutput, filename, subfolder),
    uploadPath: (filePath: string): Promise<{ ok: boolean; name?: string; error?: string }> =>
      ipcRenderer.invoke(IPC.comfy.uploadPath, filePath),
    uploadUrl: (url: string): Promise<{ ok: boolean; name?: string; error?: string }> =>
      ipcRenderer.invoke(IPC.comfy.uploadUrl, url),
    outputFiles: (ext?: string, since?: number): Promise<ComfyOutputFileList> =>
      ipcRenderer.invoke(IPC.comfy.outputFiles, ext, since),
    psdLayers: (filename: string, subfolder: string, thumb?: number): Promise<PsdLayerSheet> =>
      ipcRenderer.invoke(IPC.comfy.psdLayers, filename, subfolder, thumb),
    psdLayerImage: (filename: string, subfolder: string, index: number): Promise<PsdLayerImage> =>
      ipcRenderer.invoke(IPC.comfy.psdLayerImage, filename, subfolder, index),
    output: (filename: string, subfolder: string, storage?: string): Promise<ComfyOutputData> =>
      ipcRenderer.invoke(IPC.comfy.output, filename, subfolder, storage),
    openComfy: (): Promise<void> => ipcRenderer.invoke(IPC.comfy.open)
  },
  media: {
    list: (): Promise<MediaItem[]> => ipcRenderer.invoke(IPC.media.list),
    sync: (): Promise<MediaSyncResult> => ipcRenderer.invoke(IPC.media.sync),
    remove: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC.media.remove, id),
    removeMany: (ids: string[]): Promise<{ removed: number }> =>
      ipcRenderer.invoke(IPC.media.removeMany, ids),
    batches: (): Promise<MediaBatch[]> => ipcRenderer.invoke(IPC.media.batches),
    removeBatch: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC.media.removeBatch, id)
  },
  webhook: {
    status: (): Promise<WebhookStatus> => ipcRenderer.invoke(IPC.webhook.status),
    start: (): Promise<WebhookStatus> => ipcRenderer.invoke(IPC.webhook.start),
    stop: (): Promise<WebhookStatus> => ipcRenderer.invoke(IPC.webhook.stop),
    events: (): Promise<WebhookEvent[]> => ipcRenderer.invoke(IPC.webhook.events),
    onHit: (callback: (event: WebhookEvent) => void): (() => void) => {
      const listener = (_event: unknown, payload: WebhookEvent) => callback(payload)
      ipcRenderer.on(IPC.webhook.hit, listener)
      return () => ipcRenderer.removeListener(IPC.webhook.hit, listener)
    }
  },
  llm: {
    config: (): Promise<LlmConfigView> => ipcRenderer.invoke(IPC.llm.config),
    saveConfig: (input: LlmConfigInput): Promise<LlmConfigView> =>
      ipcRenderer.invoke(IPC.llm.saveConfig, input),
    chat: (input: LlmChatInput): Promise<LlmChatResult> => ipcRenderer.invoke(IPC.llm.chat, input)
  },
  ai: {
    assist: (input: AiAssistInput): Promise<AiAssistResult> =>
      ipcRenderer.invoke(IPC.ai.assist, input)
  },
  customNodes: {
    list: (): Promise<CustomFlowNode[]> => ipcRenderer.invoke(IPC.customNodes.list),
    save: (input: CustomNodeInput): Promise<CustomFlowNode> =>
      ipcRenderer.invoke(IPC.customNodes.save, input),
    remove: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC.customNodes.remove, id)
  },
  gameDev: {
    listFlows: (): Promise<GameFlow[]> => ipcRenderer.invoke(IPC.gameDev.flows),
    saveFlow: (flow: GameFlow): Promise<GameFlow> => ipcRenderer.invoke(IPC.gameDev.saveFlow, flow),
    flowHistory: (flowId: string): Promise<GameFlow[]> =>
      ipcRenderer.invoke(IPC.gameDev.flowHistory, flowId),
    restoreFlowVersion: (flowId: string, versionAt: string): Promise<GameFlow> =>
      ipcRenderer.invoke(IPC.gameDev.restoreFlowVersion, flowId, versionAt),
    removeFlow: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC.gameDev.removeFlow, id),
    listTasks: (): Promise<AgentTask[]> => ipcRenderer.invoke(IPC.gameDev.tasks),
    dispatchTask: (input: AgentTaskInput): Promise<AgentTask> =>
      ipcRenderer.invoke(IPC.gameDev.dispatchTask, input),
    updateTaskStatus: (id: string, status: AgentTaskStatus, message?: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke(IPC.gameDev.taskStatus, id, status, message),
    removeTask: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC.gameDev.removeTask, id),
    httpRequest: (input: GameHttpRequestInput): Promise<GameHttpResponse> =>
      ipcRenderer.invoke(IPC.gameDev.httpRequest, input),
    comfyRun: (input: GameComfyRunInput): Promise<GameComfyRunResult> =>
      ipcRenderer.invoke(IPC.gameDev.comfyRun, input),
    pickImage: (): Promise<GameImagePickResult> => ipcRenderer.invoke(IPC.gameDev.pickImage),
    resolveImage: (input: GameImageResolveInput): Promise<GameImageResolveResult> =>
      ipcRenderer.invoke(IPC.gameDev.resolveImage, input),
    saveImage: (input: GameImageSaveInput): Promise<GameImageSaveResult> =>
      ipcRenderer.invoke(IPC.gameDev.saveImage, input),
    pickFiles: (): Promise<GameFilePickResult> => ipcRenderer.invoke(IPC.gameDev.pickFiles),
    copyFiles: (input: GameFileCopyInput): Promise<GameFileCopyResult> =>
      ipcRenderer.invoke(IPC.gameDev.copyFiles, input),
    pickVideo: (): Promise<GameVideoPickResult> => ipcRenderer.invoke(IPC.gameDev.pickVideo),
    resolveVideo: (input: GameVideoResolveInput): Promise<GameVideoResolveResult> =>
      ipcRenderer.invoke(IPC.gameDev.resolveVideo, input),
    saveVideo: (input: GameVideoSaveInput): Promise<GameVideoSaveResult> =>
      ipcRenderer.invoke(IPC.gameDev.saveVideo, input),
    saveVideoTo: (input: GameVideoSaveToInput): Promise<GameVideoSaveToResult> =>
      ipcRenderer.invoke(IPC.gameDev.saveVideoTo, input),
    ffmpegStatus: (): Promise<GameFfmpegStatus> => ipcRenderer.invoke(IPC.gameDev.ffmpegStatus),
    extractFrames: (input: GameFramesInput): Promise<GameFramesResult> =>
      ipcRenderer.invoke(IPC.gameDev.extractFrames, input),
    saveImageTo: (input: GameImageSaveToInput): Promise<GameImageSaveToResult> =>
      ipcRenderer.invoke(IPC.gameDev.saveImageTo, input),
    saveTextTo: (input: GameTextSaveInput): Promise<GameTextSaveResult> =>
      ipcRenderer.invoke(IPC.gameDev.saveTextTo, input),
    listImages: (dir: string): Promise<GameFlowFile[]> =>
      ipcRenderer.invoke(IPC.gameDev.listImages, dir),
    pickPreviewFile: (): Promise<GamePreviewPickResult> =>
      ipcRenderer.invoke(IPC.gameDev.pickPreviewFile),
    readPreviewFile: (filePath: string): Promise<GamePreviewReadResult> =>
      ipcRenderer.invoke(IPC.gameDev.readPreviewFile, filePath)
  },
  agent: {
    list: (): Promise<AgentInfo[]> => ipcRenderer.invoke(IPC.agent.list),
    openDir: (target: string): Promise<{ ok: boolean; message?: string }> =>
      ipcRenderer.invoke(IPC.agent.openDir, target),
    launch: (id: string): Promise<AgentLaunchResult> => ipcRenderer.invoke(IPC.agent.launch, id),
    settings: (): Promise<Record<string, AgentRunSettings>> =>
      ipcRenderer.invoke(IPC.agent.settings),
    saveSettings: (id: string, settings: AgentRunSettings): Promise<Record<string, AgentRunSettings>> =>
      ipcRenderer.invoke(IPC.agent.saveSettings, id, settings),
    previewCommand: (id: string): Promise<AgentCommandPreview> =>
      ipcRenderer.invoke(IPC.agent.previewCommand, id),
    skills: (id: string): Promise<AgentSkillsSummary> => ipcRenderer.invoke(IPC.agent.skills, id),
    runTask: (input: AgentRunInput): Promise<AgentRunResult> =>
      ipcRenderer.invoke(IPC.agent.runTask, input),
    dshCliStatus: (): Promise<DshCliStatus> => ipcRenderer.invoke(IPC.agent.dshCliStatus),
    saveDshApiKey: (apiKey: string): Promise<DshCliStatus> =>
      ipcRenderer.invoke(IPC.agent.saveDshApiKey, apiKey),
    pushDshChat: (input: { text: string; submit?: boolean }): Promise<{ ok: boolean; message?: string }> =>
      ipcRenderer.invoke(IPC.agent.pushDshChat, input)
  },
  spineWorkbench: {
    status: (): Promise<SpineWorkbenchStatus> => ipcRenderer.invoke(IPC.spineWorkbench.status),
    start: (): Promise<SpineWorkbenchStatus> => ipcRenderer.invoke(IPC.spineWorkbench.start),
    stop: (): Promise<SpineWorkbenchStatus> => ipcRenderer.invoke(IPC.spineWorkbench.stop),
    openInBrowser: (): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC.spineWorkbench.open)
  },
}

contextBridge.exposeInMainWorld('api', api)
