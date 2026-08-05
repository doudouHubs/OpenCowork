const STARTUP_LOGO_URL = './startup-logo.png'

/**
 * React 水合阶段复用 HTML 首帧壳的结构，避免静态启动画面切换时发生尺寸或位置跳变。
 * 动画样式必须留在 index.html 内联 CSS 中，否则样式包加载前仍会短暂白屏。
 */
export function StartupSplash(): React.JSX.Element {
  return (
    <div className="startup-loader" aria-hidden="true">
      <div className="startup-loader__logo">
        <img
          className="startup-loader__base"
          src={STARTUP_LOGO_URL}
          alt=""
          draggable={false}
        />
        <img
          className="startup-loader__shine"
          src={STARTUP_LOGO_URL}
          alt=""
          draggable={false}
        />
      </div>
    </div>
  )
}
