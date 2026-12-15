import { useEffect, useRef, useState } from 'react';
import {
  DoorOpen,
  Eye,
  Flame,
  Lightbulb,
  MapPin,
  Moon,
  Play,
  Square,
  Sun,
  Volume2,
  VolumeX,
  Wind,
  Zap,
} from 'lucide-react';
import { TrainSceneManager, type ProjectedHotspot } from './engine/TrainSceneManager';
import {
  RAIL_GAUGE_M,
  TRAIN_SPECS,
  type CameraPresetId,
  type TimeOfDay,
  type ToastNotice,
  type TrainId,
  type TrainInteractiveState,
} from './types/train';

const ACTION_EXPLANATIONS: Record<string, { title: string; detail: string }> = {
  whistle: {
    title: '鸣笛',
    detail: '发车或进出站时拉响汽笛或风笛，提醒站台与道口人员注意安全。',
  },
  vent: {
    title: '释放蒸汽',
    detail: '高压水蒸气推动活塞和连杆带动大动轮旋转，多余蒸汽从汽缸排水阀与烟囱排出。',
  },
  firebox: {
    title: '炉门与火膛',
    detail: '打开铁炉门可以看到燃烧的煤炭把锅炉里的水加热成高压蒸汽。',
  },
  stoke: {
    title: '添煤',
    detail: '向炉膛补充煤炭，提高火力与蒸汽供给。',
  },
  door: {
    title: '车门',
    detail: '停稳站台后打开车门方便上下车，离站前车门关闭锁紧。',
  },
  cutaway: {
    title: '车体透视',
    detail: '外壳变为半透明，可直接观察驾驶室控制台与客舱座椅排列。',
  },
  headlight: {
    title: '头灯',
    detail: '开启前照灯照亮前方钢轨与信号机。',
  },
  windows: {
    title: '推拉车窗',
    detail: '25B 型绿皮硬座车通过向上推开铝合金车窗自然通风。',
  },
  wipers: {
    title: '雨刷',
    detail: '前风挡双侧雨刷同步摆动保持视野清晰。',
  },
  engine: {
    title: 'V16 柴油机室',
    detail: '透视机车中部可观察十六缸柴油机、主发电机与车顶旋转散热风扇。',
  },
  pantograph: {
    title: '受电弓与接触网',
    detail: '碳滑板紧贴 27.5 千伏接触网取电驱动牵引电机，落弓断电后无法牵引。',
  },
  nose: {
    title: '车头开闭罩',
    detail: '打开鼻锥罩露出隐藏的密接式自动车钩，供两列动车组重联连挂。',
  },
  skirts: {
    title: '转向架裙板',
    detail: '掀开空气动力裙板，直接观察轮装通风制动盘、红色液压卡钳与空气弹簧。',
  },
  wheels: {
    title: '轮轨接触特写',
    detail: '钢轮锥形踏面压在工字钢轨顶面，内侧轮缘紧贴轨头内侧防止脱轨。',
  },
  cab: {
    title: '驾驶室',
    detail: '观察调速手柄、制动阀、风压仪表或高铁数字化双屏控制台。',
  },
  cabin: {
    title: '客舱内部',
    detail: '查看复古木质座椅、绿皮硬座小茶桌或复兴号动车座椅布局。',
  },
};

export function App() {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const managerRef = useRef<TrainSceneManager | null>(null);

  const [activeTrain, setActiveTrain] = useState<TrainId>('fuxing');
  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>('overview');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>('day');
  const [muted, setMuted] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [showHotspots, setShowHotspots] = useState(true);
  const [hotspots, setHotspots] = useState<ProjectedHotspot[]>([]);
  const [notice, setNotice] = useState<ToastNotice | null>({
    id: 1,
    title: TRAIN_SPECS.fuxing.name,
    detail: TRAIN_SPECS.fuxing.factText,
  });

  const [simState, setSimState] = useState<TrainInteractiveState>({
    motionPhase: 'stopped',
    targetSpeedKmh: 0,
    actualSpeedKmh: 0,
    stationDistanceM: 0,
    signalGreen: false,
    braking: false,
    doorsOpen: true,
    cutawayMode: false,
    headlightsOn: true,
    windowsOpen: false,
    fireboxOpen: true,
    coalLevel: 0.78,
    steamVenting: false,
    wipersActive: false,
    engineHoodOpen: false,
    pantographUp: true,
    noseHatchOpen: false,
    bogieSkirtsOpen: false,
    gridPowered: true,
  });

  const showToast = (title: string, detail: string) => {
    setNotice({ id: Date.now(), title, detail });
  };

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const mgr = new TrainSceneManager(
      el,
      {
        onStateSync: (snap) => setSimState(snap),
        onHotspotsProject: (projected) => setHotspots(projected),
        onPartClicked: (action, label) => {
          const info = ACTION_EXPLANATIONS[action];
          if (info) {
            showToast(info.title, info.detail);
          } else {
            showToast('部位交互', label);
          }
        },
      },
      'fuxing'
    );
    managerRef.current = mgr;
    const unsubAudio = mgr.audio.subscribe((snap) => {
      setAudioUnlocked(snap.unlocked);
      setMuted(snap.muted);
    });

    const unlockOnce = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-sound-btn]')) return;
      void mgr.audio.unlock();
    };
    window.addEventListener('pointerdown', unlockOnce, { capture: true });
    window.addEventListener('touchstart', unlockOnce, { capture: true });
    window.addEventListener('keydown', unlockOnce, { capture: true });

    return () => {
      window.removeEventListener('pointerdown', unlockOnce, { capture: true });
      window.removeEventListener('touchstart', unlockOnce, { capture: true });
      window.removeEventListener('keydown', unlockOnce, { capture: true });
      unsubAudio();
      mgr.dispose();
      managerRef.current = null;
    };
  }, []);

  const handleSelectTrain = (id: TrainId) => {
    setActiveTrain(id);
    setCameraPreset('overview');
    managerRef.current?.selectTrain(id);
    const spec = TRAIN_SPECS[id];
    showToast(spec.name, spec.factText);
  };

  const handleCameraPreset = (preset: CameraPresetId) => {
    setCameraPreset(preset);
    managerRef.current?.applyCameraPreset(preset, false);
    if (preset === 'wheelRail') {
      showToast(ACTION_EXPLANATIONS.wheels.title, ACTION_EXPLANATIONS.wheels.detail);
    } else if (preset === 'cab') {
      showToast(ACTION_EXPLANATIONS.cab.title, ACTION_EXPLANATIONS.cab.detail);
    } else if (preset === 'cabin') {
      showToast(ACTION_EXPLANATIONS.cabin.title, ACTION_EXPLANATIONS.cabin.detail);
    } else if (preset === 'platform') {
      showToast('站台视角', '在站台旁观察列车减速进站停稳或鸣笛加速离站。');
    } else if (preset === 'mechanism') {
      const key = activeTrain === 'steam' ? 'firebox' : activeTrain === 'green' ? 'engine' : 'pantograph';
      showToast(ACTION_EXPLANATIONS[key].title, ACTION_EXPLANATIONS[key].detail);
    }
  };

  const handleToggleTime = () => {
    const next: TimeOfDay = timeOfDay === 'day' ? 'dusk' : 'day';
    setTimeOfDay(next);
    managerRef.current?.setTimeOfDay(next);
  };

  const handleToggleMute = () => {
    const audio = managerRef.current?.audio;
    if (!audio) return;
    if (!audioUnlocked) {
      // First click while browser hasn't unlocked WebAudio yet: unlock + play gentle chime instead of muting!
      audio.setMuted(false);
      void audio.unlock().then((ok) => {
        if (ok) audio.playDoorSound(true);
      });
      showToast('声音已开启', '已激活实时引擎声、轮轨声与鸣笛音效（iPhone 请确认侧边静音键未关闭）。');
      return;
    }
    const next = !muted;
    setMuted(next);
    audio.setMuted(next);
    if (!next) {
      audio.playDoorSound(true);
    }
  };

  const spec = TRAIN_SPECS[activeTrain];
  const isMoving = simState.actualSpeedKmh > 1.5 || simState.motionPhase === 'departing';
  const speedPercent = Math.min(100, (simState.actualSpeedKmh / spec.maxSpeedKmh) * 100);
  const statusLine =
    simState.motionPhase === 'arriving'
      ? `进站减速 · 距站台 ${simState.stationDistanceM} m`
      : simState.motionPhase === 'departing'
        ? '绿灯发车 · 加速离站'
        : simState.motionPhase === 'cruising'
          ? '线路运行'
          : simState.stationDistanceM === 0
            ? '停靠 1 站台'
            : '线路停车';

  return (
    <div className="swiss-shell">
      {/* TOP SWISS STRUCTURAL HEADER */}
      <header className="swiss-header">
        <div className="swiss-brand">
          <h1 className="swiss-title">真实火车 3D 机械馆</h1>
          <p className="swiss-gauge">标准轨距 {Math.round(RAIL_GAUGE_M * 1000)} mm</p>
        </div>

        <nav className="swiss-train-nav" aria-label="选择列车">
          <button
            type="button"
            className={`swiss-train-tab ${activeTrain === 'steam' ? 'active' : ''}`}
            onClick={() => handleSelectTrain('steam')}
          >
            <span className="tab-index">01</span>
            <span className="tab-label">蒸汽机车</span>
            <span className="tab-code">BR 01</span>
          </button>
          <button
            type="button"
            className={`swiss-train-tab ${activeTrain === 'green' ? 'active' : ''}`}
            onClick={() => handleSelectTrain('green')}
          >
            <span className="tab-index">02</span>
            <span className="tab-label">绿皮火车</span>
            <span className="tab-code">DF4D-0004</span>
          </button>
          <button
            type="button"
            className={`swiss-train-tab ${activeTrain === 'fuxing' ? 'active' : ''}`}
            onClick={() => handleSelectTrain('fuxing')}
          >
            <span className="tab-index">03</span>
            <span className="tab-label">高速动车</span>
            <span className="tab-code">27.5kV</span>
          </button>
        </nav>

        <div className="swiss-tools">
          <button
            type="button"
            className={`swiss-tool-btn ${showHotspots ? 'active' : ''}`}
            onClick={() => setShowHotspots((v) => !v)}
            title="显示或隐藏车身标点"
          >
            <MapPin size={15} />
            <span>标点</span>
          </button>
          <button
            type="button"
            className="swiss-tool-btn"
            onClick={handleToggleTime}
            title="切换白天与黄昏"
          >
            {timeOfDay === 'day' ? <Sun size={15} /> : <Moon size={15} />}
            <span>{timeOfDay === 'day' ? '白天' : '黄昏'}</span>
          </button>
          <button
            type="button"
            data-sound-btn="true"
            className={`swiss-tool-btn ${!audioUnlocked ? 'active' : ''}`}
            onClick={handleToggleMute}
            title="开启或静音全部火车音效"
          >
            {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            <span>{!audioUnlocked ? '点此开声' : muted ? '已静音' : '音效开'}</span>
          </button>
        </div>
      </header>

      {/* CENTER 3D EXHIBITION APERTURE */}
      <main className="swiss-stage">
        <div ref={viewportRef} className="viewport-3d" />

        {/* Swiss Registration Crosshair Hotspots */}
        {showHotspots && (
          <div className="hotspots-layer">
            {hotspots.map(
              (hs) =>
                hs.visible && (
                  <button
                    key={hs.id}
                    type="button"
                    className="swiss-reticle"
                    style={{ left: `${hs.screenX}px`, top: `${hs.screenY}px` }}
                    onClick={() => managerRef.current?.triggerAction(hs.actionKey, hs.description)}
                    aria-label={hs.label}
                    title={hs.label}
                  >
                    <span className="reticle-mark">
                      <span className="reticle-cross" />
                    </span>
                    <span className="reticle-text">{hs.label}</span>
                  </button>
                )
            )}
          </div>
        )}

        {/* Top-Left Architectural Info Cell */}
        {notice && (
          <aside className="swiss-caption" aria-live="polite">
            <h2 className="swiss-caption-title">{notice.title}</h2>
            <p className="swiss-caption-body">{notice.detail}</p>
          </aside>
        )}

        {/* Top-Right Swiss Camera Grid */}
        <aside className="swiss-camera-strip" aria-label="视角切换">
          <button
            type="button"
            className={`swiss-cam-btn ${cameraPreset === 'overview' ? 'active' : ''}`}
            onClick={() => handleCameraPreset('overview')}
          >
            <span>全景</span>
            <span className="cam-num">1</span>
          </button>
          <button
            type="button"
            className={`swiss-cam-btn ${cameraPreset === 'wheelRail' ? 'active' : ''}`}
            onClick={() => handleCameraPreset('wheelRail')}
          >
            <span>轮轨特写</span>
            <span className="cam-num">2</span>
          </button>
          <button
            type="button"
            className={`swiss-cam-btn ${cameraPreset === 'cab' ? 'active' : ''}`}
            onClick={() => handleCameraPreset('cab')}
          >
            <span>驾驶室</span>
            <span className="cam-num">3</span>
          </button>
          <button
            type="button"
            className={`swiss-cam-btn ${cameraPreset === 'cabin' ? 'active' : ''}`}
            onClick={() => handleCameraPreset('cabin')}
          >
            <span>客舱</span>
            <span className="cam-num">4</span>
          </button>
          <button
            type="button"
            className={`swiss-cam-btn ${cameraPreset === 'mechanism' ? 'active' : ''}`}
            onClick={() => handleCameraPreset('mechanism')}
          >
            <span>{activeTrain === 'steam' ? '火膛' : activeTrain === 'green' ? '柴油机' : '受电弓'}</span>
            <span className="cam-num">5</span>
          </button>
          <button
            type="button"
            className={`swiss-cam-btn ${cameraPreset === 'platform' ? 'active' : ''}`}
            onClick={() => handleCameraPreset('platform')}
          >
            <span>站台</span>
            <span className="cam-num">6</span>
          </button>
        </aside>
      </main>

      {/* BOTTOM ASYMMETRIC SWISS DEPARTURE & MECHANISM DECK */}
      <footer className="swiss-deck" aria-label="行驶与部位控制">
        {/* Column 1: Monumental Swiss Velocity Numeral + 3px Swiss Red Velocity Rule */}
        <div className="swiss-speed-cell">
          <div className="speed-figure-row">
            <span className="speed-monumental">
              {String(Math.round(simState.actualSpeedKmh)).padStart(3, '0')}
            </span>
            <span className="speed-unit">km/h</span>
          </div>
          <div className="speed-status">{statusLine}</div>
          <div className="speed-meter-track">
            <div className="speed-meter-fill" style={{ width: `${speedPercent}%` }} />
          </div>
        </div>

        {/* Column 2: Station Departure / Arrival + Continuous Speed Slider */}
        <div className="swiss-drive-cell">
          <div className="drive-btn-row">
            {!isMoving ? (
              <button
                type="button"
                className="swiss-primary-btn"
                onClick={() => managerRef.current?.depart()}
              >
                <Play size={14} fill="currentColor" />
                <span>发车离站</span>
              </button>
            ) : (
              <button
                type="button"
                className="swiss-primary-btn"
                onClick={() => managerRef.current?.arriveAtStation()}
              >
                <Square size={13} fill="currentColor" />
                <span>进站停车</span>
              </button>
            )}

            <button
              type="button"
              className="swiss-secondary-btn"
              onClick={() => managerRef.current?.triggerAction('whistle', '鸣笛')}
            >
              <Volume2 size={14} />
              <span>鸣笛</span>
            </button>
          </div>

          <label className="throttle-row">
            <span>调速</span>
            <input
              type="range"
              className="swiss-slider"
              min={0}
              max={spec.maxSpeedKmh}
              step={activeTrain === 'steam' ? 2 : 5}
              value={Math.round(simState.targetSpeedKmh)}
              onChange={(e) => managerRef.current?.setTargetSpeed(Number(e.target.value))}
            />
            <span>{spec.maxSpeedKmh}</span>
          </label>
        </div>

        {/* Column 3: Interactive Mechanical Part Matrix */}
        <div className="swiss-parts-cell">
          <button
            type="button"
            className={`swiss-part-btn ${simState.doorsOpen ? 'on' : ''}`}
            onClick={() => managerRef.current?.triggerAction('door', '车门')}
          >
            <span className="part-state-line">
              <DoorOpen size={14} />
              <span>{simState.doorsOpen ? '已开' : '已关'}</span>
            </span>
            <span className="part-name">车门</span>
          </button>

          <button
            type="button"
            className={`swiss-part-btn ${simState.cutawayMode ? 'on' : ''}`}
            onClick={() => managerRef.current?.triggerAction('cutaway', '车体透视')}
          >
            <span className="part-state-line">
              <Eye size={14} />
              <span>{simState.cutawayMode ? '开启' : '关闭'}</span>
            </span>
            <span className="part-name">透视车内</span>
          </button>

          <button
            type="button"
            className={`swiss-part-btn ${simState.headlightsOn ? 'on' : ''}`}
            onClick={() => managerRef.current?.triggerAction('headlight', '头灯')}
          >
            <span className="part-state-line">
              <Lightbulb size={14} />
              <span>{simState.headlightsOn ? '亮起' : '熄灭'}</span>
            </span>
            <span className="part-name">头灯</span>
          </button>

          {activeTrain === 'steam' && (
            <>
              <button
                type="button"
                className={`swiss-part-btn ${simState.fireboxOpen ? 'on' : ''}`}
                onClick={() => managerRef.current?.triggerAction('firebox', '炉门与火膛')}
              >
                <span className="part-state-line">
                  <Flame size={14} />
                  <span>{simState.fireboxOpen ? '已开' : '已关'}</span>
                </span>
                <span className="part-name">炉门烧煤</span>
              </button>
              <button
                type="button"
                className="swiss-part-btn"
                onClick={() => managerRef.current?.triggerAction('stoke', '添煤')}
              >
                <span className="part-state-line">
                  <span>{Math.round(simState.coalLevel * 100)}%</span>
                </span>
                <span className="part-name">添煤炭</span>
              </button>
              <button
                type="button"
                className="swiss-part-btn"
                onClick={() => managerRef.current?.triggerAction('vent', '释放蒸汽')}
              >
                <span className="part-state-line">
                  <Wind size={14} />
                  <span>汽缸</span>
                </span>
                <span className="part-name">放蒸汽</span>
              </button>
            </>
          )}

          {activeTrain === 'green' && (
            <>
              <button
                type="button"
                className={`swiss-part-btn ${simState.engineHoodOpen ? 'on' : ''}`}
                onClick={() => managerRef.current?.triggerAction('engine', 'V16 柴油机室')}
              >
                <span className="part-state-line">
                  <span>{simState.engineHoodOpen ? '透视' : '闭合'}</span>
                </span>
                <span className="part-name">V16 柴油机</span>
              </button>
              <button
                type="button"
                className={`swiss-part-btn ${simState.windowsOpen ? 'on' : ''}`}
                onClick={() => managerRef.current?.triggerAction('windows', '推拉车窗')}
              >
                <span className="part-state-line">
                  <span>{simState.windowsOpen ? '已开' : '已关'}</span>
                </span>
                <span className="part-name">推拉车窗</span>
              </button>
              <button
                type="button"
                className={`swiss-part-btn ${simState.wipersActive ? 'on' : ''}`}
                onClick={() => managerRef.current?.triggerAction('wipers', '雨刷')}
              >
                <span className="part-state-line">
                  <span>{simState.wipersActive ? '摆动' : '停止'}</span>
                </span>
                <span className="part-name">雨刷</span>
              </button>
            </>
          )}

          {activeTrain === 'fuxing' && (
            <>
              <button
                type="button"
                className={`swiss-part-btn ${simState.pantographUp ? 'on' : ''}`}
                onClick={() => managerRef.current?.triggerAction('pantograph', '受电弓与接触网')}
              >
                <span className="part-state-line">
                  <Zap size={14} />
                  <span>{simState.pantographUp ? '通电' : '降弓'}</span>
                </span>
                <span className="part-name">受电弓</span>
              </button>
              <button
                type="button"
                className={`swiss-part-btn ${simState.noseHatchOpen ? 'on' : ''}`}
                onClick={() => managerRef.current?.triggerAction('nose', '车头开闭罩')}
              >
                <span className="part-state-line">
                  <span>{simState.noseHatchOpen ? '已开' : '闭合'}</span>
                </span>
                <span className="part-name">车头罩</span>
              </button>
              <button
                type="button"
                className={`swiss-part-btn ${simState.bogieSkirtsOpen ? 'on' : ''}`}
                onClick={() => managerRef.current?.triggerAction('skirts', '转向架裙板')}
              >
                <span className="part-state-line">
                  <span>{simState.bogieSkirtsOpen ? '掀开' : '闭合'}</span>
                </span>
                <span className="part-name">转向架裙板</span>
              </button>
            </>
          )}
        </div>
      </footer>
    </div>
  );
}

export default App;
