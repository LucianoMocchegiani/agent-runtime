import ChatStyles from './Icon.module.css';
const ICON_PATHS = {
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  chat: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  refresh: <><path d="M20 7v5h-5" /><path d="M19 12a7 7 0 1 1-2-5l3 5" /></>,
  attach: <path d="m21.4 11.1-9.2 9.4a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5" />,
  image: <><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></>,
  close: <path d="m18 6-12 12M6 6l12 12" />,
  send: <><path d="m22 2-7 20-4-9-9-4Z" /><path d="M22 2 11 13" /></>,
  stop: <rect x="5" y="5" width="14" height="14" rx="2" />,
  plus: <path d="M12 5v14M5 12h14" />,
  archive: <><path d="M3 4h18v4H3z" /><path d="M5 8v12h14V8M10 12h4" /></>,
  restore: <><path d="M3 4h18v4H3z" /><path d="M5 8v12h14V8" /><path d="M12 17v-5m-2 2 2-2 2 2" /></>,
  memory: <><path d="M12 3v18M3 12h18" /><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="2" /></>,
  settings: <><circle cx="12" cy="12" r="3.4" /><path d="M19.4 13.5a7.7 7.7 0 0 0 0-3l2-1.5-2-3.5-2.4 1a7.7 7.7 0 0 0-2.6-1.5L14 2h-4l-.4 3a7.7 7.7 0 0 0-2.6 1.5l-2.4-1-2 3.5 2 1.5a7.7 7.7 0 0 0 0 3l-2 1.5 2 3.5 2.4-1a7.7 7.7 0 0 0 2.6 1.5l.4 3h4l.4-3a7.7 7.7 0 0 0 2.6-1.5l2.4 1 2-3.5z" transform="translate(0 1) scale(.96) translate(.5 0)" /></>,
  key: <><circle cx="8" cy="15" r="4" /><path d="m10.8 12.2 8-8 2 2-2 2 2 2-2 2-2-2-3.2 3.2" /></>,
  check: <path d="m5 12 4 4L19 6" />,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  spark: <path d="m12 3 2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z" />,
  edit: <><path d="m15 5 4 4" /><path d="M4 20h4l11-11a2.1 2.1 0 0 0-4-4L4 16v4Z" /></>,
  save: <><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z" /><path d="M17 21v-8H7v8M7 3v5h8" /></>,
  cancel: <><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6m0-6-6 6" /></>,
};

export default function Icon({ name, className = '' }) {
  return (
    <svg className={[ChatStyles.uiIcon, className].filter(Boolean).join(' ')} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {ICON_PATHS[name]}
    </svg>
  );
}
