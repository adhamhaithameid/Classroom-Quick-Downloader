<script lang="ts" context="module">
  /* Lucide line icons (2px round stroke, currentColor), the same style as
     the landing page icons. They replace colour emoji, which rendered
     differently on every platform and clashed with the landing look.
     Per-icon imports keep the bundle to the icons actually used. */
  import Package from '@lucide/svelte/icons/package';
  import Globe from '@lucide/svelte/icons/globe';
  import Lock from '@lucide/svelte/icons/lock';
  import Download from '@lucide/svelte/icons/download';
  import GraduationCap from '@lucide/svelte/icons/graduation-cap';
  import Wrench from '@lucide/svelte/icons/wrench';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import Laptop from '@lucide/svelte/icons/laptop';
  import Search from '@lucide/svelte/icons/search';
  import Mail from '@lucide/svelte/icons/mail';
  import Ban from '@lucide/svelte/icons/ban';
  import Lightbulb from '@lucide/svelte/icons/lightbulb';
  import Zap from '@lucide/svelte/icons/zap';
  import Calendar from '@lucide/svelte/icons/calendar';
  import Scale from '@lucide/svelte/icons/scale';
  import Users from '@lucide/svelte/icons/users';
  import Puzzle from '@lucide/svelte/icons/puzzle';
  import KeyRound from '@lucide/svelte/icons/key-round';
  import ChartColumn from '@lucide/svelte/icons/chart-column';
  import User from '@lucide/svelte/icons/user';
  import Settings from '@lucide/svelte/icons/settings';
  import Gauge from '@lucide/svelte/icons/gauge';
  import Shield from '@lucide/svelte/icons/shield';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import FileText from '@lucide/svelte/icons/file-text';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Shuffle from '@lucide/svelte/icons/shuffle';
  import Heart from '@lucide/svelte/icons/heart';
  import CircleHelp from '@lucide/svelte/icons/circle-help';
  import Frown from '@lucide/svelte/icons/frown';
  import LogOut from '@lucide/svelte/icons/log-out';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import Bug from '@lucide/svelte/icons/bug';
  import X from '@lucide/svelte/icons/x';
  import LockOpen from '@lucide/svelte/icons/lock-open';
  import Languages from '@lucide/svelte/icons/languages';
  import House from '@lucide/svelte/icons/house';
  import ClipboardList from '@lucide/svelte/icons/clipboard-list';
  import Clock from '@lucide/svelte/icons/clock';

  export const LINE_ICONS = {
    package: Package,
    globe: Globe,
    lock: Lock,
    download: Download,
    graduation: GraduationCap,
    tool: Wrench,
    refresh: RefreshCw,
    laptop: Laptop,
    search: Search,
    mail: Mail,
    ban: Ban,
    bulb: Lightbulb,
    zap: Zap,
    calendar: Calendar,
    scale: Scale,
    users: Users,
    puzzle: Puzzle,
    key: KeyRound,
    chart: ChartColumn,
    user: User,
    settings: Settings,
    gauge: Gauge,
    shield: Shield,
    message: MessageSquare,
    file: FileText,
    pencil: Pencil,
    shuffle: Shuffle,
    heart: Heart,
    help: CircleHelp,
    frown: Frown,
    leave: LogOut,
    check: CircleCheck,
    alert: TriangleAlert,
    bug: Bug,
    close: X,
    unlock: LockOpen,
    languages: Languages,
    home: House,
    clipboard: ClipboardList,
    clock: Clock
  } as const;

  export type LineIconName = keyof typeof LINE_ICONS;
</script>

<script lang="ts">
  export let name: LineIconName;
  export let size: number | string = '1.15em';
  export let label: string | undefined = undefined;

  $: Icon = LINE_ICONS[name];
</script>

<svelte:component
  this={Icon}
  class="line-icon"
  size={size}
  stroke-width={2}
  role={label ? 'img' : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : 'true'}
/>

<style>
  :global(.line-icon) {
    display: inline-block;
    flex-shrink: 0;
    vertical-align: -0.18em;
  }
</style>
