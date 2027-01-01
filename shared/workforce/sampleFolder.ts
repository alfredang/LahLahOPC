// The folder of files a sample company brings (spec section 71): the briefs, tables and pictures its labs work with.
// Pure: electron/sampleFolder.ts writes the files. Only the main process loads this, so the pictures stay out of the window's script.
import folders from "./sampleFiles.json";

/** One file of the folder: text, or the bytes of a picture in base64. `path` is from the folder, with `/`. */
export interface SampleFile { path: string; text?: string; base64?: string }
export interface SampleFolder { sample: string; folder: string; files: SampleFile[] }

export const SAMPLE_FOLDERS: SampleFolder[] = folders;
/** Where the folders are made: `Documents/LahLah OPC/<folder>`. */
export const SAMPLE_FOLDER_HOME = "LahLah OPC";
export const NO_SAMPLE_FOLDER = "Load a sample company that has a folder first.";
/** The row in the chat's + menu. */
export const sampleFolderRow = (folder: string) => `Sample folder: ${folder}`;
export const sampleFolderOf = (sampleId: unknown): SampleFolder | undefined => SAMPLE_FOLDERS.find((f) => f.sample === sampleId);

/**
 * The files to write: those that are not there yet. A file the learner has, changed or not, is never replaced.
 * `there` holds the paths in the folder, with `/`, compared without case.
 */
export function filesToWrite(plan: SampleFolder, there: Iterable<string>): SampleFile[] {
  const have = new Set([...there].map((p) => p.toLowerCase()));
  return plan.files.filter((f) => safePath(f.path) && !have.has(f.path.toLowerCase()));
}
/** A path that stays in the folder: no `..`, no name that starts with a dot, no `\`, not from the root. */
export const safePath = (p: string): boolean => !!p && !p.startsWith("/") && !p.includes("\\") && p.split("/").every((part) => part && !part.startsWith("."));
