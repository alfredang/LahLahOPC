// A member's face (spec section 21): one of twelve robots for an agent, and one of eight people or a photo for a person.
// Which one comes from shared/workforce/avatar.ts; this file only draws it. styles.css moves the robot's parts by state.
import { faceOf, personLook, robotLook, type PersonLook, type RobotLook } from "../../shared/workforce/avatar";
import { ceoOf } from "../../shared/workforce/team";
import type { Member, Team } from "../../shared/workforce/types";

const GLOW = "#7ff3e5", DARK = "#21201c";
const edge = { stroke: DARK, strokeOpacity: 0.45, strokeWidth: 2 };

const HEADS: Record<RobotLook["head"], React.ReactNode> = {
  "oval": <ellipse cx="70" cy="46" rx="35" ry="30" />,
  "rounded square": <rect x="36" y="18" width="68" height="56" rx="14" />,
  "dome": <path d="M34 72 V46 a36 34 0 0 1 72 0 V72 Z" />,
  "hexagon": <polygon points="70,14 102,30 102,62 70,78 38,62 38,30" />,
  "tall": <rect x="42" y="12" width="56" height="62" rx="24" />,
};
const EYES: Record<RobotLook["eyes"], React.ReactNode> = {
  "two dots": <><circle cx="59" cy="45" r="6.5" /><circle cx="81" cy="45" r="6.5" /></>,
  "visor": <rect x="51" y="41" width="38" height="9" rx="4.5" />,
  "two squares": <><rect x="55" y="40" width="9" height="9" rx="2" /><rect x="76" y="40" width="9" height="9" rx="2" /></>,
  "one eye": <circle cx="70" cy="45" r="9" />,
};

function RobotHeadParts({ look }: { look: RobotLook }) {
  const c = look.colour;
  return (
    <>
        {look.antennas === 2
          ? <><line x1="58" y1="22" x2="50" y2="5" stroke={DARK} strokeWidth="3" /><line x1="82" y1="22" x2="90" y2="5" stroke={DARK} strokeWidth="3" /><circle className="r-tip" cx="50" cy="5" r="5" fill={c} {...edge} /><circle className="r-tip" cx="90" cy="5" r="5" fill={c} {...edge} /></>
          : <><line x1="70" y1="18" x2="70" y2="6" stroke={DARK} strokeWidth="3" /><circle className="r-tip" cx="70" cy="6" r="5" fill={c} {...edge} /></>}
        <rect x="29" y="38" width="8" height="16" rx="3" fill={DARK} /><rect x="103" y="38" width="8" height="16" rx="3" fill={DARK} />
        <g fill={c} {...edge}>{HEADS[look.head]}</g>
        <rect x="45" y="31" width="50" height="30" rx="13" fill={DARK} />
        <g className="r-eyes" fill={GLOW}>{EYES[look.eyes]}</g>
        <g className="r-happy" fill="none" stroke={GLOW} strokeWidth="3" strokeLinecap="round"><path d="M54 47 q6 -8 12 0" /><path d="M74 47 q6 -8 12 0" /></g>
    </>
  );
}

/** The whole robot at its desk, for the live view. */
export function Robot({ n }: { n: number }) {
  const look = robotLook(n), c = look.colour;
  return (
    <svg className="robot" viewBox="0 0 140 150" aria-hidden="true">
      <ellipse cx="70" cy="143" rx="36" ry="6" fill="#000" opacity=".14" />
      <g className="r-body">
        <rect x="58" y="122" width="9" height="16" rx="4" fill={DARK} /><rect x="73" y="122" width="9" height="16" rx="4" fill={DARK} />
        <rect x="40" y="78" width="60" height="48" rx="15" fill={c} {...edge} />
        <rect x="53" y="90" width="34" height="22" rx="6" fill="#faf9f5" opacity=".9" />
        <circle className="r-led" cx="62" cy="101" r="3.5" fill="#2f6f6d" /><rect x="68" y="98" width="13" height="2.5" rx="1" fill="#c9c4b8" /><rect x="68" y="103" width="9" height="2.5" rx="1" fill="#c9c4b8" />
        <g className="r-arm-l"><rect x="24" y="82" width="15" height="32" rx="7.5" fill={c} {...edge} /><circle cx="31.5" cy="116" r="6" fill={DARK} /></g>
        <g className="r-arm-r"><rect x="101" y="82" width="15" height="32" rx="7.5" fill={c} {...edge} /><circle cx="108.5" cy="116" r="6" fill={DARK} /></g>
        <RobotHeadParts look={look} />
      </g>
      <g className="r-desk">
        <path d="M30 130 h80 l6 10 h-92 Z" fill="#5f5c56" />
        <rect x="42" y="104" width="56" height="27" rx="3" fill={DARK} /><rect className="r-screen" x="45" y="107" width="50" height="21" rx="2" fill={GLOW} />
        <g fill={DARK} opacity=".55"><rect x="49" y="111" width="22" height="2.5" rx="1" /><rect x="49" y="116" width="34" height="2.5" rx="1" /><rect x="49" y="121" width="16" height="2.5" rx="1" /></g>
      </g>
    </svg>
  );
}

/** The robot's head alone, for a small avatar. */
export const RobotHead = ({ n }: { n: number }) => (
  <svg className="face-art" viewBox="22 -4 96 86" aria-hidden="true"><RobotHeadParts look={robotLook(n)} /></svg>
);

/** A head and shoulders in a circle. */
export function PersonFace({ look, className = "face-art" }: { look: PersonLook; className?: string }) {
  return (
    <svg className={className} viewBox="2 4 96 96" aria-hidden="true">
      <circle cx="50" cy="52" r="46" fill="#f6eedd" stroke="#d9d4c8" strokeWidth="2" />
      {look.longHair && <path d="M29 46 q0 -27 21 -27 q21 0 21 27 v24 q0 5 -5 5 h-32 q-5 0 -5 -5 Z" fill={look.hair} />}
      <path d="M19 88 q4 -22 31 -22 q27 0 31 22 a46 46 0 0 1 -62 0 Z" fill={look.top} />
      <rect x="44" y="56" width="12" height="13" rx="5" fill={look.skin} />
      <circle cx="50" cy="44" r="17" fill={look.skin} />
      {look.longHair
        ? <path d="M32 46 q-1 -24 18 -24 q19 0 18 24 q-5 -13 -18 -13 q-13 0 -18 13 Z" fill={look.hair} />
        : <path d="M33 42 q2 -20 18 -19 q16 0 17 17 q-6 -8 -16 -9 q-10 6 -19 11 Z" fill={look.hair} />}
      <circle cx="44" cy="46" r="2" fill={DARK} /><circle cx="56" cy="46" r="2" fill={DARK} />
      <path d="M45 53 q5 4 10 0" fill="none" stroke="#7a3a22" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** A member's face in a circle: the robot's head, the person's drawing or their photo. `member` null is the CEO, or a person when there is none. */
export function Avatar({ team, member, size = 30 }: { team: Team; member: Member | null | undefined; size?: number }) {
  const who = member ?? ceoOf(team);
  const face = who ? faceOf(team.members, who) : { kind: "person" as const, id: "person-1", look: personLook(1) };
  return (
    <span className={`avatar face ${face.kind}`} data-avatar={face.id} style={{ width: size, height: size }} aria-hidden="true">
      {face.kind === "robot" ? <RobotHead n={face.look.n} /> : face.kind === "photo" ? <img src={face.url} alt="" draggable={false} /> : <PersonFace look={face.look} />}
    </span>
  );
}

/** The large figure of the live view: the whole robot for an agent; a person's circle or photo. */
export function Figure({ team, member }: { team: Team; member: Member }) {
  const face = faceOf(team.members, member);
  if (face.kind === "robot") return <Robot n={face.look.n} />;
  if (face.kind === "photo") return <img className="robot photo" src={face.url} alt="" draggable={false} />;
  return <PersonFace look={face.look} className="robot" />;
}
