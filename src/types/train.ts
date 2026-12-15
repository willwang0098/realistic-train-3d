export type TrainId = 'steam' | 'green' | 'fuxing';

export type CameraPresetId =
  | 'overview'
  | 'wheelRail'
  | 'cab'
  | 'cabin'
  | 'mechanism'
  | 'platform';

export type MotionPhase = 'stopped' | 'departing' | 'cruising' | 'arriving';

export type TimeOfDay = 'day' | 'dusk';

export interface TrainSpec {
  id: TrainId;
  name: string;
  subtitle: string;
  era: string;
  maxSpeedKmh: number;
  cruiseSpeedKmh: number;
  mechanismLabel: string;
  mechanismHint: string;
  factText: string;
}

export interface TrainInteractiveState {
  // Motion & Station
  motionPhase: MotionPhase;
  targetSpeedKmh: number;
  actualSpeedKmh: number;
  stationDistanceM: number; // 0 = perfectly aligned at station platform
  signalGreen: boolean;
  braking: boolean;

  // Shared interactive parts
  doorsOpen: boolean;
  cutawayMode: boolean; // Reveals interior cabin, cab & engine/firebox
  headlightsOn: boolean;
  windowsOpen: boolean;

  // Steam (Rocket 1829) specific
  fireboxOpen: boolean;
  coalLevel: number; // 0..1
  steamVenting: boolean;

  // Green Train (DF4B + YZ25B) specific
  wipersActive: boolean;
  engineHoodOpen: boolean;

  // Fuxing CR400AF specific
  pantographUp: boolean;
  noseHatchOpen: boolean;
  bogieSkirtsOpen: boolean;
  gridPowered: boolean; // True when pantographUp && overhead wire contact active
}

export interface HotspotDefinition {
  id: string;
  trainId: TrainId | 'all';
  label: string;
  description: string;
  localPosition: [number, number, number];
  actionKey: string;
}

export interface ToastNotice {
  id: number;
  title: string;
  detail: string;
}

export const RAIL_GAUGE_M = 1.435;
export const RAIL_HEAD_WIDTH_M = 0.073;
export const RAIL_HALF_SPAN_M = RAIL_GAUGE_M / 2 + RAIL_HEAD_WIDTH_M / 2; // 0.754m centerline
export const RAIL_TOP_Y = 0.188; // Exact Y coordinate where conical wheel tread touches rail head
export const CATENARY_WIRE_Y = 5.34; // Standard high-speed rail contact wire height

export const TRAIN_SPECS: Record<TrainId, TrainSpec> = {
  steam: {
    id: 'steam',
    name: '经典重型蒸汽列车 · BR 01（5 节编组）',
    subtitle: '煤水车干线蒸汽机车牵引 4 节复古长途客车 · 116 米长编组',
    era: '蒸汽时代',
    maxSpeedKmh: 130,
    cruiseSpeedKmh: 85,
    mechanismLabel: '火膛烧煤与连杆',
    mechanismHint: '打开驾驶室看红炭燃烧，观察三对大动轮连杆并释放高压蒸汽',
    factText: '煤炭在炉膛里烧红，把大锅炉里的水加热成高压蒸汽，推动汽缸活塞和连杆带动三对大铁轮牵引长编组客车。',
  },
  green: {
    id: 'green',
    name: '中国内燃绿皮列车 · DF4D（6 节编组）',
    subtitle: '中国东风 4D-0004 内燃机车牵引 5 节墨绿硬座客车 · 138 米长编组',
    era: '内燃时代',
    maxSpeedKmh: 145,
    cruiseSpeedKmh: 110,
    mechanismLabel: '东风 4D 机车',
    mechanismHint: '近距离观察中国东风 4D 内燃机车、三轴转向架与 5 节客车真实座椅内饰',
    factText: '中国东风 4D 内燃机车烧柴油带动发电机驱动车轮，牵引 5 节熟悉的墨绿色长途客车厢跑遍大江南北。',
  },
  fuxing: {
    id: 'fuxing',
    name: '高速电力动车组 · 27.5kV（6 节编组）',
    subtitle: '双头流线型高速动车组（头车 + 4 节客舱 + 尾车）· 134 米编组',
    era: '高速时代',
    maxSpeedKmh: 350,
    cruiseSpeedKmh: 310,
    mechanismLabel: '受电弓与电网',
    mechanismHint: '升降车顶受电弓紧贴 27.5kV 高压接触网取电，透视查看驾驶室与多节客舱座椅',
    factText: '车顶受电弓紧贴头顶 27.5 千伏高压接触网取电驱动牵引电机，前后双流线车头牵引 6 节编组平稳疾驰。',
  },
};
