import type { CSSProperties } from 'react';
import { ICON_PATHS } from './fluent.generated';

/**
 * The app's icons: Microsoft's Fluent UI System Icons, the family Power BI and Office use, copied into
 * fluent.generated.ts by scripts/build-icons.mjs. The names are the app's own (they began as Lucide names).
 */
export interface IconProps {
  /** Width and height in pixels. 16 and below use Fluent's 16px drawing where it has one, so lines stay crisp. */
  size?: number;
  /**
   * Two-tone: the filled shape, faintly tinted in the icon's own colour, under the outline. On by default from 20px
   * (the ribbon's large buttons, the view rail, the start page), off for small icons, which stay plain outlines.
   */
  duo?: boolean;
  className?: string;
  style?: CSSProperties;
  'aria-hidden'?: boolean | 'true' | 'false';
  'aria-label'?: string;
  /** Accepted so older call sites compile; Fluent icons are drawn at a fixed weight. */
  strokeWidth?: number;
}

export type IconName = keyof typeof ICON_PATHS;
export type AppIcon = (props: IconProps) => JSX.Element;

function make(name: IconName): AppIcon {
  const p = ICON_PATHS[name] as { r20: string[]; f20: string[]; r16?: string[] };
  function Icon({ size = 20, duo = size >= 20, className, style, strokeWidth: _w, ...aria }: IconProps) {
    const small = size <= 16 && p.r16 !== undefined;
    const box = small ? 16 : 20;
    const outline = small ? p.r16! : p.r20;
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox={`0 0 ${box} ${box}`} fill="currentColor"
        className={['odx-icon', duo && 'odx-icon--duo', className].filter(Boolean).join(' ')} style={style}
        focusable="false" role={aria['aria-label'] ? 'img' : undefined} {...aria}
      >
        {duo && !small && p.f20.map((d, i) => <path key={`f${i}`} className="odx-icon__fill" d={d} />)}
        {outline.map((d, i) => <path key={i} d={d} />)}
      </svg>
    );
  }
  Icon.displayName = `Icon(${name})`;
  return Icon;
}

export const ArrowDown = make('ArrowDown');
export const ArrowUp = make('ArrowUp');
export const BetweenHorizontalEnd = make('BetweenHorizontalEnd');
export const CalendarClock = make('CalendarClock');
export const CalendarDays = make('CalendarDays');
export const DrillIn = make('DrillIn');
export const CaseSensitive = make('CaseSensitive');
export const ChartArea = make('ChartArea');
export const ChartBarBig = make('ChartBarBig');
export const ChartColumnBig = make('ChartColumnBig');
export const ChartLine = make('ChartLine');
export const ChartPie = make('ChartPie');
export const ChartScatter = make('ChartScatter');
export const Check = make('Check');
export const ChevronDown = make('ChevronDown');
export const ChevronLeft = make('ChevronLeft');
export const ChevronRight = make('ChevronRight');
export const ChevronUp = make('ChevronUp');
export const CircleAlert = make('CircleAlert');
export const CircleCheck = make('CircleCheck');
export const CircleHelp = make('CircleHelp');
export const CirclePlay = make('CirclePlay');
export const CircleSlash = make('CircleSlash');
export const CircleUserRound = make('CircleUserRound');
export const CloudUpload = make('CloudUpload');
export const Copy = make('Copy');
export const Database = make('Database');
export const Donut = make('Donut');
export const Download = make('Download');
export const Eraser = make('Eraser');
export const Eye = make('Eye');
export const EyeOff = make('EyeOff');
export const FileArchive = make('FileArchive');
export const FileChartColumn = make('FileChartColumn');
export const FileCode = make('FileCode');
export const FileInput = make('FileInput');
export const FilePlus2 = make('FilePlus2');
export const FileSpreadsheet = make('FileSpreadsheet');
export const FileText = make('FileText');
export const Formats = make('Formats');
export const SimpleMode = make('SimpleMode');
export const Filter = make('Filter');
export const FolderOpen = make('FolderOpen');
export const FolderSearch = make('FolderSearch');
export const GripVertical = make('GripVertical');
export const Hash = make('Hash');
export const House = make('House');
export const Image = make('Image');
export const Info = make('Info');
export const LayoutDashboard = make('LayoutDashboard');
export const LayoutGrid = make('LayoutGrid');
export const Link2 = make('Link2');
export const ListFilter = make('ListFilter');
export const ListTree = make('ListTree');
export const LockKeyhole = make('LockKeyhole');
export const LogOut = make('LogOut');
export const Maximize = make('Maximize');
export const Merge = make('Merge');
export const ButtonIcon = make('ButtonIcon');
export const Link = make('Link');
export const Shapes = make('Shapes');
export const ClipboardPaste = make('ClipboardPaste');
export const Cut = make('Cut');
export const EnterData = make('EnterData');
export const History = make('History');
export const UpdateData = make('UpdateData');
export const FormatPainter = make('FormatPainter');
export const Gauge = make('Gauge');
export const Funnel = make('Funnel');
export const Waterfall = make('Waterfall');
export const Treemap = make('Treemap');
export const GaugeDial = make('GaugeDial');
export const CardUi = make('CardUi');
export const RowCards = make('RowCards');
export const ButtonTiles = make('ButtonTiles');
export const ListTiles = make('ListTiles');
export const TextFind = make('TextFind');
export const KeyValues = make('KeyValues');
export const TreeSplit = make('TreeSplit');
export const SlideText = make('SlideText');
export const Import = make('Import');
export const Keyboard = make('Keyboard');
export const PaintBucket = make('PaintBucket');
export const Pause = make('Pause');
export const QuickMeasure = make('QuickMeasure');
export const RefreshCw = make('RefreshCw');
export const Transform = make('Transform');
export const Wallpaper = make('Wallpaper');
export const ColumnSplit = make('ColumnSplit');
export const FillDown = make('FillDown');
export const GroupRows = make('GroupRows');
export const Replace = make('Replace');
export const RowsDismiss = make('RowsDismiss');
export const Unpivot = make('Unpivot');
export const MessageSquare = make('MessageSquare');
export const Minus = make('Minus');
export const Monitor = make('Monitor');
export const MonitorSmartphone = make('MonitorSmartphone');
export const Moon = make('Moon');
export const MoreHorizontal = make('MoreHorizontal');
export const MoreVertical = make('MoreVertical');
export const MousePointerClick = make('MousePointerClick');
export const Network = make('Network');
export const Paintbrush = make('Paintbrush');
export const Palette = make('Palette');
export const PanelRightClose = make('PanelRightClose');
export const Pencil = make('Pencil');
export const Play = make('Play');
export const Plus = make('Plus');
export const RectangleHorizontal = make('RectangleHorizontal');
export const Redo2 = make('Redo2');
export const RotateCcw = make('RotateCcw');
export const Rows3 = make('Rows3');
export const Save = make('Save');
export const Scan = make('Scan');
export const Search = make('Search');
export const Share2 = make('Share2');
export const Sheet = make('Sheet');
export const Sigma = make('Sigma');
export const SquareFunction = make('SquareFunction');
export const SquareTerminal = make('SquareTerminal');
export const Sun = make('Sun');
export const Table = make('Table');
export const Table2 = make('Table2');
export const TableMatrix = make('TableMatrix');
export const Target = make('Target');
export const ToggleLeft = make('ToggleLeft');
export const Trash2 = make('Trash2');
export const TriangleAlert = make('TriangleAlert');
export const Type = make('Type');
export const Undo2 = make('Undo2');
export const Upload = make('Upload');
export const UserRound = make('UserRound');
export const X = make('X');
export const Bookmark = make('Bookmark');
export const BookmarkAdd = make('BookmarkAdd');
export const SyncSlicers = make('SyncSlicers');
export const Phone = make('Phone');
export const ColumnAdd = make('ColumnAdd');
export const DateMark = make('DateMark');
export const ApplySlicers = make('ApplySlicers');
