// The Kanban dispatcher (spec section 5): one pass every 15 seconds on a device that runs agents.
import type { Engine, EngineHost, Work } from "./engine";
import { cardResult, cardText, commentCard, enabledAgent, patchCard } from "./team";
import { EVERYONE, crewById, firstPerson, teamField } from "./teams";
import type { Card } from "./types";

export const TICK_MS = 15_000;
const TIMEOUT_MS = 30 * 60_000;
const MAX_RUNNING = 2;
export const TRIAGE_PROMPT = "Triage this card. Either assign it to the right team member with board_update, or split it into smaller cards with board_add and say so in a comment.";
export const TIMED_OUT = "Run timed out; queued again.";
export const NEEDS_HUMAN = "Needs a human: no one was assigned.";
/** Who the dispatcher's own comments are from. */
export const SYSTEM = "system";

const oldest = (a: Card, b: Card) => a.createdAt.localeCompare(b.createdAt);

export class Dispatcher {
  private triaging = false;
  /** Cards this device is running right now. */
  private running = new Set<string>();

  constructor(private host: EngineHost, private engine: Engine) {}

  get busy() {
    return this.triaging || this.running.size > 0;
  }

  /** One pass. Returns the work it started, so a caller can wait for it; the pass itself does not wait. */
  tick(): Promise<void>[] {
    const started: Promise<void>[] = [];
    const host = this.host;
    if (!host.consent()) return started;
    // A team's cards always go through the board; those of the whole company in Kanban, or when picked for one task.
    const waiting = () => {
      const team = host.team();
      return team.cards.filter((c) => team.mode === "kanban" || crewById(team, c.teamId).id !== EVERYONE || host.onBoard?.(c.id));
    };
    const now = host.now().getTime();

    // 1. A card that has been "running" for over 30 minutes (another device went away, or this app was
    //    closed mid-run) is queued again. A run still alive in this process is left alone.
    for (const card of waiting()) {
      if (card.status === "running" && !this.running.has(card.id) && now - Date.parse(card.updatedAt) > TIMEOUT_MS) {
        host.setTeam(commentCard(host.team(), card.id, SYSTEM, TIMED_OUT, { status: "todo", runningOn: "" }));
      }
    }

    // 2. One triage card at a time goes to the lead of its team.
    if (!this.triaging) {
      const card = waiting().filter((c) => c.status === "triage").sort(oldest)[0];
      if (card) {
        this.triaging = true;
        started.push(this.triage(card.id).finally(() => (this.triaging = false)));
      }
    }

    // 3. To-do cards assigned to an enabled agent, oldest first, two at a time.
    const team = host.team();
    const ready = waiting().filter((c) => c.status === "todo" && enabledAgent(team.members.find((m) => m.id === c.assigneeId))).sort(oldest);
    for (const card of ready) {
      if (this.running.size >= MAX_RUNNING) break;
      this.running.add(card.id);
      host.setTeam(patchCard(host.team(), card.id, { status: "running", runningOn: host.deviceName }));
      started.push(this.work(card.id, card.assigneeId!).finally(() => this.running.delete(card.id)));
    }
    return started;
  }

  /** A card is worked on by its team, as a board, whatever the structure of the team. */
  private workOf(card: Card): Work {
    return { ...teamField(crewById(this.host.team(), card.teamId)), mode: "kanban", itemId: card.itemId, projectId: card.projectId };
  }

  private async triage(cardId: string): Promise<void> {
    const host = this.host;
    const team = host.team();
    const card = team.cards.find((c) => c.id === cardId);
    if (!card) return;
    const crew = crewById(team, card.teamId), boss = crew.lead;
    // A team of people: the card is for the first of them.
    const person = crew.id !== EVERYONE && !boss && firstPerson(team, crew);
    if (person) return host.setTeam(patchCard(team, cardId, { status: "todo", assigneeId: person.id }));
    let failure = boss ? "" : "There is no enabled agent to triage cards.";
    if (boss) {
      const run = await this.engine.start(boss.id, `${TRIAGE_PROMPT}\n\n${cardText(team, card)}`, "card", this.workOf(card)).done;
      if (run.status === "failed") failure = run.error;
    }
    const after = host.team().cards.find((c) => c.id === cardId);
    if (after?.status !== "triage") return;
    if (after.assigneeId) host.setTeam(patchCard(host.team(), cardId, { status: "todo" }));
    else {
      let next = commentCard(host.team(), cardId, SYSTEM, NEEDS_HUMAN, { status: "blocked" });
      if (failure) next = commentCard(next, cardId, SYSTEM, `Triage did not finish: ${failure}`);
      host.setTeam(next);
    }
  }

  private async work(cardId: string, assigneeId: string): Promise<void> {
    const host = this.host;
    const team = host.team();
    const card = team.cards.find((c) => c.id === cardId);
    if (!card) return;
    const run = await this.engine.start(assigneeId, cardText(team, card), "card", this.workOf(card)).done;
    const now = host.team();
    if (now.cards.find((c) => c.id === cardId)?.status !== "running") return;
    if (run.status === "succeeded") host.setTeam(patchCard(now, cardId, { status: now.reviewBeforeDone ? "review" : "done", result: cardResult(run.output), runningOn: "" }));
    else host.setTeam(commentCard(now, cardId, SYSTEM, run.error, { status: "blocked", runningOn: "" }));
  }
}
