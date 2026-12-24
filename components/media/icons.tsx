import type { ReactNode, SVGProps } from 'react';

type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'>;

/** 線條圖示共用同一組外框與筆畫，大小由呼叫端以 className 決定；圖示都是裝飾，名稱寫在按鈕上。 */
function icon(children: ReactNode, defaults: IconProps = {}) {
  return function Icon({ className = 'size-5', ...props }: IconProps) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
        focusable={false}
        className={className}
        {...defaults}
        {...props}
      >
        {children}
      </svg>
    );
  };
}

export const ChevronLeftIcon = icon(<path d="m14.5 5.5-6.5 6.5 6.5 6.5" />);
export const ChevronRightIcon = icon(<path d="m9.5 5.5 6.5 6.5-6.5 6.5" />);
export const ChevronDownIcon = icon(<path d="m5.5 9.5 6.5 6.5 6.5-6.5" />);
export const ArrowUpIcon = icon(<path d="M12 19V5m-6 6 6-6 6 6" />);
export const ArrowDownIcon = icon(<path d="M12 5v14m6-6-6 6-6-6" />);
export const CloseIcon = icon(<path d="M6 6l12 12M18 6 6 18" />);
export const PlusIcon = icon(<path d="M12 5v14M5 12h14" />);
export const CheckIcon = icon(<path className="check-stroke" d="m5.5 12.5 4.2 4.2L18.5 8" pathLength={1} />, { strokeWidth: 2.6 });
export const SearchIcon = icon(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></>);
export const RefreshIcon = icon(<><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L19.5 9" /><path d="M19.5 4.5V9H15" /></>);
export const LockIcon = icon(<><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></>);
export const LogoutIcon = icon(<><path d="M10 4.5H7A2.5 2.5 0 0 0 4.5 7v10A2.5 2.5 0 0 0 7 19.5h3" /><path d="M10.5 12h9m-3.5-3.5 3.5 3.5-3.5 3.5" /></>);
export const TrashIcon = icon(<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 11.2a1.8 1.8 0 0 0 1.8 1.7h5.8a1.8 1.8 0 0 0 1.8-1.7L17.5 7M10.2 11v5m3.6-5v5" />);
export const FolderIcon = icon(<path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h4l2 2.3h7a2 2 0 0 1 2 2v7.2a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />);
export const FolderPlusIcon = icon(<><path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h4l2 2.3h7a2 2 0 0 1 2 2v7.2a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" /><path d="M12 11v5m-2.5-2.5h5" /></>);
export const MoveIcon = icon(<><path d="M3.5 11V7.5A2 2 0 0 1 5.5 5.5h4l2 2.3h7a2 2 0 0 1 2 2v7.2a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V16" /><path d="M3.5 13.5h9.5m-3-3 3 3-3 3" /></>);
export const PencilIcon = icon(<path d="m4.5 19.5.9-3.9L16 5a1.9 1.9 0 0 1 2.7 0l.3.3a1.9 1.9 0 0 1 0 2.7L8.4 18.6zM14 7l3 3" />);
export const UploadIcon = icon(<path d="M12 15.5V4.5m-4.5 4.3L12 4.5l4.5 4.3M4.5 15.5V17A2.5 2.5 0 0 0 7 19.5h10a2.5 2.5 0 0 0 2.5-2.5v-1.5" />);
export const DownloadIcon = icon(<path d="M12 4.5v11m-4.5-4.3 4.5 4.3 4.5-4.3M4.5 15.5V17A2.5 2.5 0 0 0 7 19.5h10a2.5 2.5 0 0 0 2.5-2.5v-1.5" />);
export const ExternalIcon = icon(<path d="M13.5 4.5h6v6m0-6-8.5 8.5M10 5.5H7A2.5 2.5 0 0 0 4.5 8v9A2.5 2.5 0 0 0 7 19.5h9a2.5 2.5 0 0 0 2.5-2.5v-3" />);
export const EyeIcon = icon(<><path d="M2.8 12S6 5.8 12 5.8 21.2 12 21.2 12 18 18.2 12 18.2 2.8 12 2.8 12Z" /><circle cx="12" cy="12" r="2.7" /></>);
export const EyeOffIcon = icon(<path d="M4 4l16 16M9.9 6.1A9 9 0 0 1 12 5.8c6 0 9.2 6.2 9.2 6.2a15 15 0 0 1-2.7 3.4M6.3 7.7A14.5 14.5 0 0 0 2.8 12S6 18.2 12 18.2a9 9 0 0 0 4-.9M10.1 10.2a2.7 2.7 0 0 0 3.8 3.7" />);
export const ImageIcon = icon(<><rect x="3.5" y="5" width="17" height="14" rx="2.5" /><circle cx="8.8" cy="10" r="1.5" /><path d="m4 17 4.8-4.3 3.4 3 3.3-3.7 5 5" /></>);
export const FilmIcon = icon(<><rect x="3.5" y="5" width="17" height="14" rx="2.5" /><path d="m10.5 9.3 4.3 2.7-4.3 2.7z" fill="currentColor" /></>);
export const HomeIcon = icon(<path d="m4 11.5 8-7 8 7M6 10v7.5a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V10" />);
export const RestoreIcon = icon(<><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9" /><path d="M4.5 4.5V9H9" /></>);
export const AlertIcon = icon(<><path d="M12 4 2.9 19.5h18.2z" /><path d="M12 10v4.5m0 2.4v.1" /></>);
export const InfoIcon = icon(<><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5m0-8.2v.1" /></>);
export const GridIcon = icon(<><rect x="4.5" y="4.5" width="6" height="6" rx="1.5" /><rect x="13.5" y="4.5" width="6" height="6" rx="1.5" /><rect x="4.5" y="13.5" width="6" height="6" rx="1.5" /><rect x="13.5" y="13.5" width="6" height="6" rx="1.5" /></>);
export const GridDenseIcon = icon(<>{[4.5, 10.25, 16].flatMap(y => [4.5, 10.25, 16].map(x => <rect key={`${x}-${y}`} x={x} y={y} width="3.5" height="3.5" rx="0.9" />))}</>);
export const MoreIcon = icon(<><circle cx="12" cy="5.5" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="12" cy="18.5" r="1.6" /></>, { fill: 'currentColor', stroke: 'none' });
export const PlayIcon = icon(<path d="M8 5.5v13l10.5-6.5z" />, { fill: 'currentColor', strokeWidth: 1.2 });
export const ShareIcon = icon(<path d="M12 14.5V3.8m-3.7 3.6L12 3.8l3.7 3.6M8 10.5H6.8a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h10.4a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H16" />);
export const ZoomInIcon = icon(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4M11 8.5v5M8.5 11h5" /></>);
export const ZoomOutIcon = icon(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4M8.5 11h5" /></>);
