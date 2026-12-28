// "Avatar" in the member editor (spec section 21): Automatic and the twelve robots for an agent;
// the eight drawings and a photo of their own for a person.
import { useRef, useState } from "react";
import { PEOPLE, PHOTO_SIZE, ROBOTS, avatarChoice, faceOf, fitPhoto, personLook, squareCrop } from "../../shared/workforce/avatar";
import type { Member, Team } from "../../shared/workforce/types";
import { PersonFace, RobotHead } from "./Avatar";

/** The picture cut to a square in the middle, scaled to 160 by 160 and saved as a JPEG that fits. Null when it cannot be read or made small enough. */
async function photoFrom(file: File): Promise<string | null> {
  try {
    const image = await createImageBitmap(file);
    const { x, y, side } = squareCrop(image.width, image.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = PHOTO_SIZE;
    const pen = canvas.getContext("2d");
    if (!pen || side < 1) return null;
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
    pen.drawImage(image, x, y, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
    return fitPhoto((quality) => canvas.toDataURL("image/jpeg", quality));
  } catch {
    return null;
  }
}

export function AvatarPick({ team, member, onPick }: { team: Team; member: Member; onPick(patch: Pick<Member, "avatar" | "photo">): void }) {
  const [note, setNote] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const choice = avatarChoice(member);
  const numbers = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  const tile = (id: string, label: string, art: React.ReactNode) => (
    <button key={id} type="button" role="radio" className="avatar-tile" data-avatar-choice={id || "auto"} aria-checked={choice === id} aria-label={label} title={label}
      onClick={() => { setNote(""); onPick({ avatar: id || undefined, photo: id === "photo" ? member.photo : undefined }); }}>{art}</button>
  );
  const usePhoto = async (picked: File | undefined) => {
    if (!picked) return;
    const photo = await photoFrom(picked);
    if (!photo) return setNote("That picture could not be used. Try a JPEG or a PNG.");
    setNote("");
    onPick({ avatar: "photo", photo });
  };
  const auto = faceOf(team.members, { ...member, avatar: undefined });
  return (
    <div className="stack" data-avatar-pick>
      <span id="avatar-label">Avatar</span>
      <div className="avatar-tiles" role="radiogroup" aria-labelledby="avatar-label">
        {member.kind === "agent" ? (
          <>
            {tile("", "Automatic", <><RobotHead n={auto.kind === "robot" ? auto.look.n : 1} /><small>Auto</small></>)}
            {numbers(ROBOTS).map((n) => tile(`robot-${n}`, `Robot ${n}`, <RobotHead n={n} />))}
          </>
        ) : (
          <>
            {numbers(PEOPLE).map((n) => tile(n === 1 && !choice ? "" : `person-${n}`, personLook(n).name, <PersonFace look={personLook(n)} />))}
            {choice === "photo" && tile("photo", "Your photo", <img src={member.photo} alt="" />)}
          </>
        )}
      </div>
      {member.kind === "human" && (
        <div className="buttons">
          <input ref={file} type="file" hidden accept="image/jpeg,image/png,image/webp,image/gif" aria-label="Photo file" onChange={(e) => { void usePhoto(e.target.files?.[0]); e.target.value = ""; }} />
          <button type="button" className="btn" onClick={() => file.current?.click()}>Use a photo…</button>
          {choice === "photo" && <button type="button" className="btn" onClick={() => onPick({ avatar: undefined, photo: undefined })}>Remove photo</button>}
          <small>A photo is saved in the team file, so it travels with an export.</small>
        </div>
      )}
      {note && <small className="problem" role="alert">{note}</small>}
    </div>
  );
}
