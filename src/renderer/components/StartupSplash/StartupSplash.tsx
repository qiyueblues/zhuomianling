import { useState } from "react";
import type { CSSProperties } from "react";
import { APP_NAME } from "../../../shared/constants/app";

interface StartupSplashProps {
  leaving?: boolean;
  statusText?: string;
}

function getInitialElapsedMs(): number {
  const shownAt = window.__desktopPetStartupSurfaceShownAt;
  if (typeof shownAt !== "number" || !Number.isFinite(shownAt)) {
    return 0;
  }
  return Math.max(0, Math.min(8000, Math.round(performance.now() - shownAt)));
}

export function StartupSplash({
  leaving = false,
  statusText = "正在唤醒本地桌宠"
}: StartupSplashProps): JSX.Element {
  // Capture FCP-relative elapsed time once on mount so CSS choreography
  // continues at the exact millisecond where index.html's static placeholder left off.
  const [elapsedMs] = useState<number>(getInitialElapsedMs);
  const style = elapsedMs > 0
    ? ({ "--startup-elapsed": `${elapsedMs}ms` } as CSSProperties)
    : undefined;
  const displayedStatus = leaving ? "准备就绪" : statusText;

  return (
    <div
      className={`startupSplash${leaving ? " leaving" : ""}`}
      style={style}
      role="status"
      aria-live="polite"
      aria-label={displayedStatus}
    >
      <div className="startupGrid" aria-hidden="true" />
      <div className="startupAura" aria-hidden="true" />
      <div className="startupRing r1" aria-hidden="true" />
      <div className="startupRing r2" aria-hidden="true" />

      <div className="startupStage">
        <div className="startupMascot" aria-hidden="true">
          <svg
            className="startupMascotSvg"
            viewBox="20 0 320 236"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <defs>
              <radialGradient id="sp-shadow-grad" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#635394" stopOpacity="0.22" />
                <stop offset="60%" stopColor="#635394" stopOpacity="0.08" />
                <stop offset="100%" stopColor="#635394" stopOpacity="0" />
              </radialGradient>

              <radialGradient id="sp-body-grad" cx="42%" cy="30%" r="72%">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="60%" stopColor="#fcfbff" />
                <stop offset="86%" stopColor="#efe8ff" />
                <stop offset="100%" stopColor="#dfd3fc" />
              </radialGradient>

              <radialGradient id="sp-rim-cyan" cx="24%" cy="82%" r="56%">
                <stop offset="0%" stopColor="#8ce8f2" stopOpacity="0.32" />
                <stop offset="100%" stopColor="#8ce8f2" stopOpacity="0" />
              </radialGradient>

              <radialGradient id="sp-body-shade" cx="76%" cy="76%" r="54%">
                <stop offset="0%" stopColor="#b79bf0" stopOpacity="0.3" />
                <stop offset="100%" stopColor="#b79bf0" stopOpacity="0" />
              </radialGradient>

              <linearGradient id="sp-stem-grad" x1="108" y1="76" x2="144" y2="38" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="100%" stopColor="#f3edff" />
              </linearGradient>

              <linearGradient id="sp-gem-light" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="100%" stopColor="#efe8ff" />
              </linearGradient>

              <linearGradient id="sp-gem-purple" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#ebd4ff" />
                <stop offset="52%" stopColor="#c59cf8" />
                <stop offset="100%" stopColor="#9f74e8" />
              </linearGradient>

              <linearGradient id="sp-eye-grad" x1="50%" y1="0%" x2="50%" y2="100%">
                <stop offset="0%" stopColor="#26174d" />
                <stop offset="56%" stopColor="#432880" />
                <stop offset="100%" stopColor="#6541b0" />
              </linearGradient>

              <radialGradient id="sp-eye-iris" cx="50%" cy="68%" r="54%">
                <stop offset="0%" stopColor="#b594ff" stopOpacity="0.72" />
                <stop offset="100%" stopColor="#b594ff" stopOpacity="0" />
              </radialGradient>

              <radialGradient id="sp-blush-grad" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#ff9bb0" stopOpacity="0.56" />
                <stop offset="58%" stopColor="#ffa5b8" stopOpacity="0.24" />
                <stop offset="100%" stopColor="#ffa5b8" stopOpacity="0" />
              </radialGradient>

              <radialGradient id="sp-paw-grad" cx="42%" cy="28%" r="72%">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="68%" stopColor="#faf7ff" />
                <stop offset="100%" stopColor="#e2d6fc" />
              </radialGradient>

              <linearGradient id="sp-bezel-grad" x1="148" y1="118" x2="286" y2="212" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#857ca8" />
                <stop offset="48%" stopColor="#6c648f" />
                <stop offset="100%" stopColor="#524a73" />
              </linearGradient>

              <linearGradient id="sp-bezel-rim" x1="148" y1="118" x2="250" y2="206" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.72" />
                <stop offset="36%" stopColor="#ffffff" stopOpacity="0.14" />
                <stop offset="100%" stopColor="#2f284a" stopOpacity="0.32" />
              </linearGradient>

              <linearGradient id="sp-screen-off" x1="162" y1="132" x2="272" y2="198" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#e5dff7" />
                <stop offset="100%" stopColor="#d0c8ec" />
              </linearGradient>

              <linearGradient id="sp-screen-on" x1="162" y1="132" x2="272" y2="198" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="46%" stopColor="#f5f1ff" />
                <stop offset="100%" stopColor="#dff0ff" />
              </linearGradient>

              <linearGradient id="sp-sheen-grad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
                <stop offset="50%" stopColor="#ffffff" stopOpacity="0.78" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>

              <filter id="sp-screen-shadow" x="-16%" y="-18%" width="136%" height="148%">
                <feDropShadow dx="0" dy="10" stdDeviation="10" floodColor="#463875" floodOpacity="0.14" />
              </filter>

              <filter id="sp-spirit-glow" x="-18%" y="-18%" width="136%" height="136%">
                <feDropShadow dx="0" dy="8" stdDeviation="9" floodColor="#7c5cc4" floodOpacity="0.14" />
              </filter>

              <clipPath id="sp-body-clip">
                <ellipse cx="132" cy="128" rx="58" ry="55" />
              </clipPath>

              <clipPath id="sp-screen-clip">
                <rect x="170" y="142" width="104" height="62" rx="11" />
              </clipPath>
            </defs>

            {/* Ambient Floor Shadow */}
            <ellipse className="startupFloorShadow" cx="192" cy="224" rx="96" ry="11" fill="url(#sp-shadow-grad)" />

            {/* Background Sparkles */}
            <g className="startupSpark s1">
              <path
                d="M54 84 C55.6 77.5, 57.5 75.6, 64 74 C57.5 72.4, 55.6 70.5, 54 64 C52.4 70.5, 50.5 72.4, 44 74 C50.5 75.6, 52.4 77.5, 54 84 Z"
                fill="#b892ff"
              />
            </g>
            <g className="startupSpark s2">
              <path
                d="M206 58 C207 53.5, 208.5 52, 213 51 C208.5 50, 207 48.5, 206 44 C205 48.5, 203.5 50, 199 51 C203.5 52, 205 53.5, 206 58 Z"
                fill="#6ed4e5"
              />
            </g>
            <g className="startupSpark s3">
              <circle cx="272" cy="96" r="3.4" fill="#ffb1c6" />
            </g>
            <g className="startupSpark s4">
              <circle cx="62" cy="166" r="2.8" fill="#82dcf0" />
            </g>

            {/* Mascot Layer (physically behind the mini monitor so she peeks out from behind it) */}
            <g className="startupSpiritGroup" filter="url(#sp-spirit-glow)">
              <g className="startupSpiritFloat">
                {/* Tiny Dangling Foot & Wiggle Arcs */}
                <g className="startupFootGroup">
                  <path
                    d="M117 176 C115 193, 123 201, 132 200 C141 199, 146 192, 146 179 Z"
                    fill="url(#sp-body-grad)"
                  />
                  <path
                    d="M117 178 C115 193, 123 201, 132 200 C141 199, 146 192, 146 180"
                    stroke="#7b5cc4"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <ellipse cx="131" cy="193" rx="4.5" ry="2.8" fill="#ffffff" opacity="0.72" />
                </g>
                <g className="startupFootArcs" stroke="#8869cf" strokeWidth="2.4" strokeLinecap="round">
                  <path d="M107 190 C108 197, 113 202, 119 204" />
                  <path d="M101 194 C103 202, 109 208, 116 210" opacity="0.72" />
                </g>

                {/* Main Plump Mochi Body */}
                <ellipse
                  cx="132"
                  cy="128"
                  rx="60"
                  ry="57"
                  fill="url(#sp-body-grad)"
                  stroke="#7b5cc4"
                  strokeWidth="3.8"
                />
                <g clipPath="url(#sp-body-clip)">
                  <circle cx="94" cy="158" r="46" fill="url(#sp-rim-cyan)" />
                  <ellipse cx="164" cy="164" rx="46" ry="38" fill="url(#sp-body-shade)" />
                </g>
                {/* Glossy Head Highlights */}
                <ellipse
                  cx="145"
                  cy="86"
                  rx="13.5"
                  ry="6.6"
                  transform="rotate(14 145 86)"
                  fill="#ffffff"
                  opacity="0.92"
                />
                <ellipse
                  cx="164"
                  cy="95"
                  rx="5.2"
                  ry="3"
                  transform="rotate(24 164 95)"
                  fill="#ffffff"
                  opacity="0.82"
                />

                {/* Curved Antenna Sprout + Signature Twin Pixel Diamonds */}
                <g className="startupAntennaGroup">
                  <path
                    d="M106 78 C108 55, 121 40, 141 35 L147 45 C132 48, 123 58, 123 74 Z"
                    fill="url(#sp-stem-grad)"
                  />
                  <path d="M107 79 C112 72, 120 71, 123 76 Z" fill="#fefeff" />
                  <path
                    d="M106 78 C108 55, 121 40, 141 35"
                    stroke="#7b5cc4"
                    strokeWidth="3.6"
                    strokeLinecap="round"
                  />
                  <path
                    d="M123 74 C123 58, 132 48, 147 45"
                    stroke="#7b5cc4"
                    strokeWidth="3.6"
                    strokeLinecap="round"
                  />

                  <g className="startupAntennaGems">
                    <rect
                      x="126"
                      y="19"
                      width="18.5"
                      height="18.5"
                      rx="3.8"
                      transform="rotate(-12 135.2 28.2)"
                      fill="url(#sp-gem-light)"
                      stroke="#8a6cd2"
                      strokeWidth="3.1"
                    />
                    <rect
                      x="144"
                      y="36"
                      width="18.5"
                      height="18.5"
                      rx="3.8"
                      transform="rotate(-10 153.2 45.2)"
                      fill="url(#sp-gem-purple)"
                      stroke="#7b5cc4"
                      strokeWidth="3.1"
                    />
                    <rect
                      x="147.5"
                      y="39.5"
                      width="6"
                      height="3"
                      rx="1.5"
                      transform="rotate(-10 150.5 41)"
                      fill="#ffffff"
                      opacity="0.55"
                    />
                  </g>

                  <g className="startupAntennaSpark">
                    <path
                      d="M174 30 C175.4 24.4, 177.4 22.4, 183 21 C177.4 19.6, 175.4 17.6, 174 12 C172.6 17.6, 170.6 19.6, 165 21 C170.6 22.4, 172.6 24.4, 174 30 Z"
                      fill="#a980f8"
                    />
                  </g>
                </g>

                {/* Cute Head-Tilted Face */}
                <g transform="rotate(-11 132 128)">
                  {/* Left Cheek Blush */}
                  <ellipse cx="95" cy="145" rx="14.5" ry="10.2" fill="url(#sp-blush-grad)" />
                  <g stroke="#ee8198" strokeWidth="1.9" strokeLinecap="round" opacity="0.72">
                    <path d="M90 147 L91.8 142.6" />
                    <path d="M95 147.6 L96.8 143.2" />
                    <path d="M100 147.2 L101.8 142.8" />
                  </g>
                  <ellipse cx="87.5" cy="140" rx="3.4" ry="1.8" transform="rotate(-8 87.5 140)" fill="#ffffff" opacity="0.9" />

                  {/* Right Cheek Blush */}
                  <ellipse cx="166" cy="138" rx="13.5" ry="9.4" fill="url(#sp-blush-grad)" />
                  <g stroke="#ee8198" strokeWidth="1.9" strokeLinecap="round" opacity="0.72">
                    <path d="M160.5 140.4 L162.3 136" />
                    <path d="M165.3 140.6 L167.1 136.2" />
                    <path d="M170.1 140 L171.9 135.6" />
                  </g>
                  <ellipse cx="171.8" cy="132.5" rx="3.2" ry="1.7" transform="rotate(-8 171.8 132.5)" fill="#ffffff" opacity="0.9" />

                  {/* Left Eye */}
                  <g className="startupEye left">
                    <ellipse cx="109" cy="127" rx="11.2" ry="14.6" fill="url(#sp-eye-grad)" stroke="#2b1954" strokeWidth="1.6" />
                    <ellipse cx="109.8" cy="133.5" rx="6.8" ry="6" fill="url(#sp-eye-iris)" />
                    <rect x="103" y="118.4" width="7.2" height="7.2" rx="1.9" transform="rotate(-8 106.6 122)" fill="#ffffff" />
                    <circle cx="113.5" cy="125.4" r="2.1" fill="#ffffff" />
                  </g>
                  <path
                    className="startupEyeClosed left"
                    d="M99.5 129.5 Q109 121.5 118.5 129.5"
                    stroke="#341f66"
                    strokeWidth="3.4"
                    strokeLinecap="round"
                  />

                  {/* Right Eye */}
                  <g className="startupEye right">
                    <ellipse cx="153" cy="122" rx="10.9" ry="14.2" fill="url(#sp-eye-grad)" stroke="#2b1954" strokeWidth="1.6" />
                    <ellipse cx="153.8" cy="128.3" rx="6.5" ry="5.8" fill="url(#sp-eye-iris)" />
                    <rect x="147.2" y="113.8" width="7" height="7" rx="1.9" transform="rotate(-8 150.7 117.3)" fill="#ffffff" />
                    <circle cx="157.4" cy="120.4" r="2" fill="#ffffff" />
                  </g>
                  <path
                    className="startupEyeClosed right"
                    d="M143.8 124.5 Q153 116.8 162.2 124.5"
                    stroke="#341f66"
                    strokeWidth="3.4"
                    strokeLinecap="round"
                  />
                </g>
              </g>
            </g>

            {/* Frosted Mini Monitor Screen (in front of body, behind gripping paws) */}
            <g className="startupScreenGroup" filter="url(#sp-screen-shadow)">
              <rect
                x="156"
                y="128"
                width="132"
                height="90"
                rx="22"
                fill="url(#sp-bezel-grad)"
                stroke="#433b63"
                strokeWidth="2.8"
              />
              <rect
                x="159.5"
                y="131.5"
                width="125"
                height="83"
                rx="18.5"
                stroke="url(#sp-bezel-rim)"
                strokeWidth="2"
              />
              <rect
                x="167.5"
                y="139.5"
                width="109"
                height="67"
                rx="13.5"
                fill="#40385e"
                opacity="0.34"
              />
              <g clipPath="url(#sp-screen-clip)">
                <rect x="170" y="142" width="104" height="62" rx="11" fill="url(#sp-screen-off)" />
                <g className="startupScreenBoot">
                  <rect x="170" y="142" width="104" height="62" rx="11" fill="url(#sp-screen-on)" />
                  <path
                    d="M175 174 L175 150 C175 146.8, 177.8 144.5, 181.5 144.5 L204 144.5 C189 149.2, 179.5 159, 175 174 Z"
                    fill="#ffffff"
                    opacity="0.88"
                  />
                  <circle cx="246" cy="182" r="32" fill="#9bd8ff" opacity="0.16" />
                </g>
                <g className="startupScreenMark" opacity="0.32">
                  <path
                    d="M222 182.5 C223.7 176, 225 174.7, 231.5 173 C225 171.3, 223.7 170, 222 163.5 C220.3 170, 219 171.3, 212.5 173 C219 174.7, 220.3 176, 222 182.5 Z"
                    fill="#9b7df0"
                  />
                </g>
                <g className="startupScreenSheen">
                  <rect
                    x="190"
                    y="120"
                    width="42"
                    height="112"
                    transform="rotate(24 211 176)"
                    fill="url(#sp-sheen-grad)"
                  />
                </g>
              </g>
            </g>

            {/* Foreground Gripping Mochi Paws (planted firmly on monitor edges) */}
            <g className="startupPawsGroup">
              <g className="startupPawLeft">
                <path
                  d="M142 155 C153 145, 169 151, 168 164 C167 175, 155 181, 144 179 Z"
                  fill="url(#sp-paw-grad)"
                />
                <path
                  d="M143 155 C153 145, 169 151, 168 164 C167 175, 155 181, 145 179"
                  stroke="#7b5cc4"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <ellipse cx="156" cy="158" rx="4.5" ry="2.4" transform="rotate(-18 156 158)" fill="#ffffff" opacity="0.88" />
              </g>

              <g className="startupPawTop">
                <ellipse
                  cx="192"
                  cy="129"
                  rx="13.8"
                  ry="10"
                  transform="rotate(6 192 129)"
                  fill="url(#sp-paw-grad)"
                  stroke="#7b5cc4"
                  strokeWidth="3.5"
                />
                <ellipse cx="190" cy="124.8" rx="5.2" ry="2.2" transform="rotate(6 190 124.8)" fill="#ffffff" opacity="0.9" />
              </g>
            </g>
          </svg>
        </div>

        <div className="startupCopy">
          <strong className="startupBrandName">{APP_NAME}</strong>
          <span className="startupStatusText">{displayedStatus}</span>
        </div>

        <div className="startupProgress" aria-hidden="true">
          <span />
        </div>
      </div>
    </div>
  );
}
