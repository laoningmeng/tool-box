# 给项目内置 Python 运行时安装本地大模型（Xiaomi-OCR）的推理依赖
# 用法：npm run setup:ocr
#       powershell -NoProfile -ExecutionPolicy Bypass -File scripts/install-ocr-deps.ps1
# 可选：-Cpu（不装 CUDA 版 torch，体积小很多但推理慢）、-IndexUrl <镜像>、-Cuda <cu126|cu128>
#
# 说明：
#   - torch / torchvision 体积很大（CUDA 版解压后约 3GB），装在 runtime/python 里，
#     该目录已在 .gitignore 中，不会进仓库；
#   - transformers 的版本按模型卡（README）验证过的组合来，换版本前先确认模型能加载；
#   - 只有装了这套依赖，页面上的「加载模型」才能真正跑起来。

param(
  [string]$IndexUrl = 'https://mirrors.aliyun.com/pypi/simple',
  [string]$Cuda = 'cu126',
  [switch]$Cpu,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$python = Join-Path $root 'runtime\python\python.exe'
if (-not (Test-Path $python)) {
  throw "未找到内置 Python 运行时：$python`n请先执行 npm run setup:python"
}

$env:PIP_DISABLE_PIP_VERSION_CHECK = '1'

# 模型卡验证过的组合
$torchVersion = '2.14.0'
$visionVersion = '0.29.0'
$transformersVersion = '5.17.0'

function Install-FromMirrors {
  param([string[]]$Arguments, [string]$Label)

  $mirrors = @($IndexUrl, 'https://pypi.tuna.tsinghua.edu.cn/simple', 'https://pypi.org/simple') |
    Select-Object -Unique
  foreach ($mirror in $mirrors) {
    Write-Host "==> $Label（源：$mirror）"
    $pipArgs = @('-m', 'pip', 'install', '--no-input', '--no-warn-script-location') + $Arguments + @('--index-url', $mirror)
    if ($Force) { $pipArgs += '--upgrade' }
    & $python @pipArgs
    if ($LASTEXITCODE -eq 0) { return $true }
    Write-Host '    该源安装失败，换下一个'
  }
  return $false
}

if (-not $Cpu) {
  # CUDA 版 torch 只在 PyTorch 官方源/镜像里有；国内直连 download.pytorch.org 经常超时，按顺序回退
  $torchIndexes = @(
    "https://download.pytorch.org/whl/$Cuda",
    "https://mirror.nju.edu.cn/pytorch/whl/$Cuda",
    "https://mirrors.sjtug.sjtu.edu.cn/pytorch-wheels/$Cuda/"
  )
  Write-Host "==> 安装 torch $torchVersion + torchvision $visionVersion（CUDA $Cuda）"
  $installed = $false
  foreach ($torchIndex in $torchIndexes) {
    Write-Host "    源：$torchIndex"
    $pipArgs = @('-m', 'pip', 'install', '--no-input', '--no-warn-script-location',
      "torch==$torchVersion", "torchvision==$visionVersion", '--index-url', $torchIndex)
    if ($Force) { $pipArgs += '--upgrade' }
    & $python @pipArgs
    if ($LASTEXITCODE -eq 0) {
      $installed = $true
      break
    }
    Write-Host '    该源装不上，换下一个'
  }
  if (-not $installed) {
    Write-Host '    CUDA 版装不上，退回 CPU 版（仍可运行，只是慢）'
    $Cpu = $true
  }
}

if ($Cpu) {
  Write-Host "==> 安装 CPU 版 torch $torchVersion + torchvision $visionVersion"
  if (-not (Install-FromMirrors -Arguments @("torch==$torchVersion", "torchvision==$visionVersion") -Label 'CPU 版 torch')) {
    throw 'torch 安装失败。请检查网络，或手动执行：runtime\python\python.exe -m pip install torch torchvision'
  }
}

if (-not (Install-FromMirrors -Arguments @("transformers==$transformersVersion", 'accelerate', 'pillow') -Label "transformers $transformersVersion")) {
  throw 'transformers 安装失败'
}

Write-Host '==> 校验导入'
& $python -c "import torch, transformers, torchvision, PIL; print('torch', torch.__version__, '| cuda', torch.cuda.is_available(), '| transformers', transformers.__version__, '| torchvision', torchvision.__version__)"
if ($LASTEXITCODE -ne 0) { throw '推理依赖导入失败' }

Write-Host '==> 完成。回到应用「本地大模型 · Xiaomi-OCR」页面点「加载模型」即可'
