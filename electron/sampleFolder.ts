// Writes the folder of a sample company (spec section 71) beside the learner's documents. Nothing that is there is replaced.
import fs from "node:fs";
import path from "node:path";
import { filesToWrite, type SampleFolder } from "../shared/workforce/sampleFolder";

/** Makes `<home>/<folder>` with every file of the plan that is not there yet, and gives the folder. */
export function writeSampleFolder(home: string, plan: SampleFolder): string {
  const root = path.join(home, plan.folder);
  fs.mkdirSync(root, { recursive: true });
  const there = plan.files.filter((f) => fs.existsSync(path.join(root, ...f.path.split("/")))).map((f) => f.path);
  for (const file of filesToWrite(plan, there)) {
    const to = path.join(root, ...file.path.split("/"));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    // `wx`: a file that appeared meanwhile is left alone.
    try {
      fs.writeFileSync(to, file.base64 !== undefined ? Buffer.from(file.base64, "base64") : file.text ?? "", { flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
  return root;
}
