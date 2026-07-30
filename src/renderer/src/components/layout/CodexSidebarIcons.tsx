import type { ReactNode, SVGProps } from 'react'

type CodexSidebarIconProps = SVGProps<SVGSVGElement>

interface CodexIconBaseProps extends CodexSidebarIconProps {
  children: ReactNode
}

// 这些路径来自本机已解包的 Codex 侧边栏 bundle；统一使用 currentColor 才能继承项目主题状态色。
function CodexIconBase({ children, ...props }: CodexIconBaseProps): React.JSX.Element {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      focusable="false"
      viewBox="0 0 16 16"
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      {children}
    </svg>
  )
}

export function CodexNewTaskIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props}>
      <path
        d="M6.33325 1.88379C6.58178 1.88379 6.78345 2.08546 6.78345 2.33398C6.78328 2.58237 6.58168 2.78418 6.33325 2.78418H4.66626C3.62638 2.78435 2.78362 3.62711 2.78345 4.66699V11.334C2.78361 12.3739 3.62637 13.2176 4.66626 13.2178H11.3333C12.3733 13.2178 13.2169 12.374 13.217 11.334V9.66699C13.2172 9.41872 13.418 9.21795 13.6663 9.21777C13.9147 9.21777 14.1163 9.41861 14.1165 9.66699V11.334C14.1163 12.871 12.8703 14.1172 11.3333 14.1172H4.66626C3.12932 14.117 1.88322 12.8709 1.88306 11.334V4.66699C1.88323 3.13006 3.12933 1.88396 4.66626 1.88379H6.33325Z"
        fill="currentColor"
      />
      <path
        clipRule="evenodd"
        d="M10.8948 2.375C11.6494 1.63227 12.8628 1.63698 13.6116 2.38574C14.362 3.13643 14.3637 4.35266 13.6165 5.10644L9.36353 9.39355C9.01402 9.74579 8.56977 9.98985 8.08521 10.0967L6.17603 10.5166C5.74813 10.6107 5.36686 10.2296 5.46118 9.80176L5.88208 7.89746C5.98978 7.4105 6.23578 6.96428 6.59106 6.61426L10.8948 2.375ZM12.9749 3.02148C12.5756 2.62258 11.9289 2.62086 11.5266 3.0166L7.2229 7.25586C6.99148 7.4839 6.83116 7.77457 6.76099 8.0918L6.44165 9.53711L7.89185 9.21777C8.20744 9.14811 8.49721 8.98919 8.72485 8.75976L12.9778 4.47266C13.3759 4.07066 13.375 3.42164 12.9749 3.02148Z"
        fill="currentColor"
        fillRule="evenodd"
      />
    </CodexIconBase>
  )
}

export function CodexSearchIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props}>
      <path
        d="M7.11426 1.83398C10.0332 1.83398 12.3994 4.20017 12.3994 7.11914C12.3994 8.29247 12.0168 9.37657 11.3701 10.2539L14.0703 12.9541C14.3052 13.1891 14.3052 13.5691 14.0703 13.8041C13.8354 14.039 13.4553 14.039 13.2203 13.8041L10.5205 11.1045C9.64333 11.7511 8.55902 12.1338 7.38574 12.1338C4.46678 12.1338 2.10059 9.76759 2.10059 6.84863C2.10059 3.92967 4.46678 1.56348 7.38574 1.56348L7.11426 1.83398ZM7.11426 2.98438C4.85729 2.98438 3.02734 4.81433 3.02734 7.07129C3.02734 9.32826 4.85729 11.1582 7.11426 11.1582C9.37122 11.1582 11.2012 9.32826 11.2012 7.07129C11.2012 4.81433 9.37122 2.98438 7.11426 2.98438Z"
        fill="currentColor"
      />
    </CodexIconBase>
  )
}

export function CodexCanvasIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props}>
      <path
        d="M2.5 2.25H13.5C14.1904 2.25 14.75 2.80964 14.75 3.5V12.5C14.75 13.1904 14.1904 13.75 13.5 13.75H2.5C1.80964 13.75 1.25 13.1904 1.25 12.5V3.5C1.25 2.80964 1.80964 2.25 2.5 2.25ZM2.5 3.25C2.36193 3.25 2.25 3.36193 2.25 3.5V10.7119L5.27441 7.6875C5.56731 7.3946 6.04219 7.3946 6.33508 7.6875L8.2041 9.55664L10.6846 7.07617C10.9775 6.78328 11.4524 6.78328 11.7453 7.07617L13.75 9.08105V3.5C13.75 3.36193 13.6381 3.25 13.5 3.25H2.5ZM13.75 10.4951L11.2148 7.95996L8.73437 10.4404C8.44148 10.7333 7.9666 10.7333 7.67371 10.4404L5.80469 8.57129L2.25 12.126V12.5C2.25 12.6381 2.36193 12.75 2.5 12.75H13.5C13.6381 12.75 13.75 12.6381 13.75 12.5V10.4951Z"
        fill="currentColor"
      />
      <circle cx="5.25" cy="5.25" fill="currentColor" r="1" />
    </CodexIconBase>
  )
}

export function CodexScheduleIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props}>
      <path
        d="M8 1.75C11.4518 1.75 14.25 4.54822 14.25 8C14.25 11.4518 11.4518 14.25 8 14.25C4.54822 14.25 1.75 11.4518 1.75 8C1.75 4.54822 4.54822 1.75 8 1.75ZM8 2.875C5.16954 2.875 2.875 5.16954 2.875 8C2.875 10.8305 5.16954 13.125 8 13.125C10.8305 13.125 13.125 10.8305 13.125 8C13.125 5.16954 10.8305 2.875 8 2.875ZM8 4.125C8.31066 4.125 8.5625 4.37684 8.5625 4.6875V7.70898L10.7676 9.91406C10.9873 10.1338 10.9873 10.49 10.7676 10.71C10.5479 10.9297 10.1917 10.9297 9.97168 10.71L7.60254 8.34082C7.49704 8.23529 7.4375 8.09217 7.4375 7.94238V4.6875C7.4375 4.37684 7.68934 4.125 8 4.125Z"
        fill="currentColor"
      />
    </CodexIconBase>
  )
}

export function CodexExtensionsIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props}>
      <path
        d="M7.99902 1.5C8.41324 1.5 8.74902 1.83579 8.74902 2.25V4.03125H10.5312C11.8119 4.03125 12.75 5.01334 12.75 6.21875C12.75 7.42416 11.8119 8.40625 10.5312 8.40625H8.74902V10.1875C8.74902 10.6017 8.41324 10.9375 7.99902 10.9375C7.58481 10.9375 7.24902 10.6017 7.24902 10.1875V8.40625H5.46875C4.1881 8.40625 3.25 7.42416 3.25 6.21875C3.25 5.01334 4.1881 4.03125 5.46875 4.03125H7.24902V2.25C7.24902 1.83579 7.58481 1.5 7.99902 1.5ZM5.46875 5.53125C5.0019 5.53125 4.75 5.84388 4.75 6.21875C4.75 6.59362 5.0019 6.90625 5.46875 6.90625H10.5312C10.9981 6.90625 11.25 6.59362 11.25 6.21875C11.25 5.84388 10.9981 5.53125 10.5312 5.53125H5.46875Z"
        fill="currentColor"
      />
      <path d="M3 10.75H13V13.25H3V10.75Z" fill="currentColor" opacity="0.72" />
    </CodexIconBase>
  )
}

export function CodexSidebarCloseIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props}>
      <path
        d="M2.25 2.25H13.75V13.75H2.25V2.25ZM3.25 3.25V12.75H6.75V3.25H3.25ZM7.75 3.25V12.75H12.75V3.25H7.75Z"
        fill="currentColor"
      />
      <path
        d="M10.6445 5.64648L8.29102 8L10.6445 10.3535L9.9375 11.0605L6.87695 8L9.9375 4.93945L10.6445 5.64648Z"
        fill="currentColor"
      />
    </CodexIconBase>
  )
}

export function CodexFolderIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props}>
      <path
        clipRule="evenodd"
        d="M4.75488 2.1416C5.30942 2.14164 5.74594 2.23705 6.11816 2.38965C6.48323 2.53934 6.76728 2.73817 7.00391 2.9043L7.02148 2.91699C7.47057 3.23238 7.8162 3.47463 8.55176 3.47461H11.333C12.7194 3.47484 13.8311 4.61217 13.8311 6L13.875 6.38281H13.8594C14.8729 6.38292 15.5982 7.3629 15.3018 8.33203L14.0068 12.5586C13.7703 13.3297 13.0576 13.8563 12.251 13.8564H3.83984C3.4199 13.8564 3.04144 13.7174 2.73828 13.4883L2.67383 13.4346C1.99907 12.9811 1.55577 12.2065 1.55566 11.3311L0.941406 4.66699C0.941406 3.2792 2.05315 2.1419 3.43945 2.1416H4.75488ZM4.7627 7.42969C4.56039 7.42972 4.3807 7.5625 4.32129 7.75586L3.08594 11.7891C2.96123 12.1965 3.18214 12.6072 3.54883 12.7529C3.63476 12.7768 3.74102 12.7958 3.88184 12.8086H12.251C12.5974 12.8085 12.9033 12.5821 13.0049 12.251L14.2998 8.02539C14.3901 7.72947 14.1688 7.42979 13.8594 7.42969H4.7627ZM3.43945 3.19141C2.64724 3.1917 1.99121 3.84481 1.99121 4.66699L2.49316 10.1201L3.32031 7.44922C3.51452 6.81571 4.10008 6.38284 4.7627 6.38281H12.8252L12.7812 6C12.7812 5.22902 12.2045 4.607 11.4795 4.53223L11.333 4.52441H8.55176C8.05756 4.52442 7.64464 4.44062 7.2666 4.2793C6.91453 4.12896 6.6274 3.92345 6.41797 3.77637L6.40039 3.76367C6.16212 3.59639 5.96404 3.46151 5.71973 3.36133C5.54113 3.28812 5.32754 3.2289 5.05176 3.2041L4.75488 3.19141H3.43945Z"
        fill="currentColor"
        fillRule="evenodd"
      />
    </CodexIconBase>
  )
}

export function CodexFolderOpenIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props}>
      <path
        d="M2.50195 3.25H6.29199L7.36914 4.3291H12.75C13.3313 4.3291 13.75 4.85923 13.6221 5.42676L12.3379 11.1221C12.2446 11.5358 11.8776 11.8291 11.4531 11.8291H2.6748C2.09287 11.8291 1.67343 11.2977 1.80273 10.7295L3.08984 5.07324C3.1834 4.66173 3.54871 4.37012 3.9707 4.37012H6.9541L6.09082 3.50586C6.04356 3.45853 5.97937 3.43164 5.91211 3.43164H2.50195V3.25ZM3.9707 5.37012C3.91531 5.37012 3.86759 5.40844 3.85547 5.46191L2.56836 11.1182C2.5514 11.1927 2.60681 11.2646 2.68262 11.2646H11.4531C11.5086 11.2646 11.5562 11.2264 11.5684 11.1729L12.8525 5.47754C12.8694 5.40234 12.8134 5.3291 12.7363 5.3291H3.9707V5.37012Z"
        fill="currentColor"
      />
    </CodexIconBase>
  )
}

export function CodexServerIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props} viewBox="0 0 24 24">
      <rect
        height="8"
        rx="2"
        ry="2"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
        width="20"
        x="2"
        y="2"
      />
      <rect
        height="8"
        rx="2"
        ry="2"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
        width="20"
        x="2"
        y="14"
      />
      <path d="M6 6H6.01M6 18H6.01" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
    </CodexIconBase>
  )
}

export function CodexLoaderIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props} viewBox="0 0 24 24">
      <path
        d="M21 12a9 9 0 1 1-6.219-8.56"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </CodexIconBase>
  )
}

export function CodexPinIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props} viewBox="0 0 24 24">
      <path
        d="M12 17V22"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
      <path
        d="M9 10.76A2 2 0 0 1 7.89 12.55L6.11 13.45A2 2 0 0 0 5 15.24V16A1 1 0 0 0 6 17H18A1 1 0 0 0 19 16V15.24A2 2 0 0 0 17.89 13.45L16.11 12.55A2 2 0 0 1 15 10.76V7A1 1 0 0 1 16 6A2 2 0 0 0 16 2H8A2 2 0 0 0 8 6A1 1 0 0 1 9 7V10.76Z"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </CodexIconBase>
  )
}

export function CodexChevronRightIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props}>
      <path
        d="M6.10059 3.9502L10.1504 8L6.10059 12.0498L5.39355 11.3428L8.73633 8L5.39355 4.65723L6.10059 3.9502Z"
        fill="currentColor"
      />
    </CodexIconBase>
  )
}

export function CodexChevronDownIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return <CodexChevronRightIcon {...props} className={`${props.className ?? ''} rotate-90`} />
}

export function CodexSortIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props}>
      <path
        d="M10.0008 11.2038C10.2946 11.2038 10.5328 11.442 10.5328 11.7358C10.5328 12.0297 10.2946 12.2679 10.0008 12.2679H6.00078C5.70697 12.2679 5.46875 12.0297 5.46875 11.7358C5.46875 11.442 5.70697 11.2038 6.00078 11.2038H10.0008Z"
        fill="currentColor"
      />
      <path
        d="M12.0008 7.46787C12.2946 7.46787 12.5328 7.70609 12.5328 7.9999C12.5328 8.29372 12.2946 8.53193 12.0008 8.53193H4.00078C3.70697 8.53193 3.46875 8.29372 3.46875 7.9999C3.46875 7.70609 3.70697 7.46787 4.00078 7.46787H12.0008Z"
        fill="currentColor"
      />
      <path
        d="M14.0008 3.73193C14.2946 3.73193 14.5328 3.97015 14.5328 4.26396C14.5328 4.55778 14.2946 4.796 14.0008 4.796H2.00078C1.70697 4.796 1.46875 4.55778 1.46875 4.26396C1.46875 3.97015 1.70697 3.73193 2.00078 3.73193H14.0008Z"
        fill="currentColor"
      />
    </CodexIconBase>
  )
}

export function CodexUploadIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props}>
      <path d="M8 1.75L11.25 5H9V9.25H7V5H4.75L8 1.75Z" fill="currentColor" />
      <path
        d="M3 8.75C3.27614 8.75 3.5 8.97386 3.5 9.25V12.25C3.5 12.3881 3.61193 12.5 3.75 12.5H12.25C12.3881 12.5 12.5 12.3881 12.5 12.25V9.25C12.5 8.97386 12.7239 8.75 13 8.75C13.2761 8.75 13.5 8.97386 13.5 9.25V12.25C13.5 12.9404 12.9404 13.5 12.25 13.5H3.75C3.05964 13.5 2.5 12.9404 2.5 12.25V9.25C2.5 8.97386 2.72386 8.75 3 8.75Z"
        fill="currentColor"
      />
    </CodexIconBase>
  )
}

export function CodexPlusIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props}>
      <path
        d="M8 2.83496C8.36713 2.83496 8.66504 3.13287 8.66504 3.5V7.33496H12.5C12.8671 7.33496 13.165 7.63287 13.165 8C13.165 8.36713 12.8671 8.66504 12.5 8.66504H8.66504V12.5C8.66504 12.8671 8.36713 13.165 8 13.165C7.63287 13.165 7.33496 12.8671 7.33496 12.5V8.66504H3.5C3.13287 8.66504 2.83496 8.36713 2.83496 8C2.83496 7.63287 3.13287 7.33496 3.5 7.33496H7.33496V3.5C7.33496 3.13287 7.63287 2.83496 8 2.83496Z"
        fill="currentColor"
      />
    </CodexIconBase>
  )
}

export function CodexMoreIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props} viewBox="0 0 21 21">
      <path
        d="M3.20001 7.9999C3.20001 7.1725 3.8707 6.50195 4.69806 6.50195C5.52546 6.50195 6.19691 7.1725 6.19708 7.9999C6.19708 8.8273 5.52557 9.49893 4.69806 9.49893C3.8707 9.49876 3.20001 8.8272 3.20001 7.9999Z"
        fill="currentColor"
      />
      <path
        d="M8.70132 7.9999C8.70132 7.1725 9.37284 6.50195 10.2003 6.50195C11.0277 6.50195 11.6982 7.1725 11.6984 7.9999C11.6984 8.8273 11.0277 9.49893 10.2003 9.49893C9.37284 9.49893 8.70132 8.8273 8.70132 7.9999Z"
        fill="currentColor"
      />
      <path
        d="M13.8018 7.9999C13.8018 7.1725 14.4725 6.50195 15.2998 6.50195C16.1272 6.50195 16.7977 7.1725 16.7979 7.9999C16.7979 8.8273 16.1272 9.49893 15.2998 9.49893C14.4725 9.49893 13.8018 8.8273 13.8018 7.9999Z"
        fill="currentColor"
      />
    </CodexIconBase>
  )
}

export function CodexSettingsIcon(props: CodexSidebarIconProps): React.JSX.Element {
  return (
    <CodexIconBase {...props}>
      <path
        d="M6.91699 1.75H9.08301L9.38672 3.1543C9.70021 3.2561 9.99519 3.37818 10.2695 3.51855L11.4912 2.78027L13.0225 4.31152L12.2842 5.5332C12.4246 5.80756 12.5466 6.10252 12.6484 6.41602L14.0527 6.71973V8.88574L12.6484 9.18945C12.5466 9.50294 12.4246 9.79794 12.2842 10.0723L13.0225 11.2939L11.4912 12.8252L10.2695 12.0869C9.99519 12.2273 9.70021 12.3494 9.38672 12.4512L9.08301 13.8555H6.91699L6.61328 12.4512C6.29979 12.3494 6.0048 12.2273 5.73047 12.0869L4.50879 12.8252L2.97754 11.2939L3.71582 10.0723C3.57538 9.79794 3.45337 9.50294 3.35156 9.18945L1.94727 8.88574V6.71973L3.35156 6.41602C3.45337 6.10252 3.57538 5.80756 3.71582 5.5332L2.97754 4.31152L4.50879 2.78027L5.73047 3.51855C6.0048 3.37818 6.29979 3.2561 6.61328 3.1543L6.91699 1.75ZM8 5.5C6.61929 5.5 5.5 6.61929 5.5 8C5.5 9.38071 6.61929 10.5 8 10.5C9.38071 10.5 10.5 9.38071 10.5 8C10.5 6.61929 9.38071 5.5 8 5.5Z"
        fill="currentColor"
      />
    </CodexIconBase>
  )
}
