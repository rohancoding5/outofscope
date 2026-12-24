import { checkClaims } from "./claims.js";
import type { Changes } from "./git.js";
import { place, weigh } from "./match.js";
import { findRisks } from "./risk.js";
import type { Report } from "./types.js";
import { topicTerms } from "./words.js";

export async function check(changes: Changes, task: string, description: string): Promise<Report> {
  const { files, root, compared } = changes;
  const hunks = files.flatMap((file) => file.hunks);
  const hasTask = task.trim() !== "";
  const placed = hasTask
    ? place(files, task, await weigh(root, files, task))
    : hunks.map((hunk) => ({ hunk, scope: "unclear" as const, why: "no task was given", score: 0 }));

  const notes: string[] = [];
  if (hasTask && topicTerms(task).size < 3) notes.push("the task is very short, so there is little to compare with. A sentence or two works better.");
  if (hasTask && placed.length > 0 && !placed.some((item) => item.scope === "task")) notes.push("nothing in this diff clearly matches the task. Check that it's the right task and the right range.");
  const folders = new Set(files.map((file) => file.path.split("/")[0]));
  if (files.length > 20 || (files.length > 8 && folders.size > 5)) notes.push(`this touches ${files.length} files in ${folders.size} top-level places, so it may be easier to review as smaller changes.`);

  return {
    compared,
    hasTask,
    hasDescription: description.trim() !== "",
    files: files.length,
    added: hunks.reduce((sum, hunk) => sum + hunk.added.length, 0),
    removed: hunks.reduce((sum, hunk) => sum + hunk.removed.length, 0),
    placed,
    risks: findRisks(files, task),
    claims: description.trim() ? checkClaims(description, files) : [],
    notes,
    review: null,
  };
}
