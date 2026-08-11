import './assets/main.css'
import { createRoot } from 'react-dom/client'
import { initializeI18n } from './locales'
import { installStreamingPerfMonitor } from './lib/streaming-perf'
import { StartupSplash } from './components/StartupSplash'

const isNotifyWindow = window.location.hash.startsWith('#notify')
const appView = new URLSearchParams(window.location.search).get('appView')

installStreamingPerfMonitor()

const root = createRoot(document.getElementById('root')!)
const rendererStartupStartedAt = performance.now()

function recordRendererStartupPhase(phase: string): void {
  if (!import.meta.env.DEV) return
  console.debug('[RendererStartup]', phase, {
    durationMs: Math.round(performance.now() - rendererStartupStartedAt)
  })
}

async function renderWindowSurface(): Promise<void> {
  const i18nPromise = initializeI18n()

  if (isNotifyWindow) {
    const componentPromise = import('./components/notify/NotifyWindow')
    const [{ NotifyWindow }] = await Promise.all([componentPromise, i18nPromise])
    root.render(<NotifyWindow />)
    return
  }

  if (appView === 'pet') {
    const componentPromise = import('./components/pet/PetWindow')
    const [{ PetWindow }] = await Promise.all([componentPromise, i18nPromise])
    root.render(<PetWindow />)
    return
  }

  if (appView === 'ssh') {
    const componentPromise = import('./components/ssh/SshWindowApp')
    const [{ SshWindowApp }] = await Promise.all([componentPromise, i18nPromise])
    root.render(<SshWindowApp />)
    return
  }

  // 主窗口先接管静态启动壳，避免 App/i18n 的异步模块加载期间出现空白。
  root.render(<StartupSplash />)
  recordRendererStartupPhase('startup_splash_rendered')

  const appModulePromise = import('./App')
  const [{ default: App }] = await Promise.all([appModulePromise, i18nPromise])
  recordRendererStartupPhase('app_and_i18n_ready')
  root.render(<App />)
  recordRendererStartupPhase('app_rendered')
}

void renderWindowSurface().catch((error) => {
  console.error('[Renderer] Failed to load window surface:', error)
  if (appView === 'pet') {
    // 透明桌宠加载失败时不能回退到通用错误页，否则浅色主题会重新铺满一层白底窗口。
    root.render(<div className="h-screen w-screen bg-transparent" />)
    return
  }
  root.render(
    <div className="flex min-h-screen items-center justify-center bg-background px-6 text-center text-sm text-destructive">
      Failed to load this window. Please reopen it or restart OpenCoWork.
    </div>
  )
})
