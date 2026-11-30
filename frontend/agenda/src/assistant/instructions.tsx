import { useRef, useState } from "react";
import { client } from "../reads";
import { aiData, type AI } from "./api";
import { aiSettingsChanged } from "./review-events";

type Instruction = AI["AIInstructionProposalResponse"];
const exact = (proposal_id: string) => ({ path: { proposal_id } });

export function InstructionCard({ proposal, disabled, busy, changed }: {
  proposal: Instruction; disabled: boolean; busy: (busy: boolean) => void; changed: (next: Instruction) => void;
}) {
  const [text, setText] = useState(proposal.proposed_instruction);
  const [notice, setNotice] = useState("");
  const [held, setHeld] = useState(false);
  const lock = useRef(false);

  function publish(current: Instruction) {
    changed(current);
    if (current.status === "accepted") window.dispatchEvent(new Event(aiSettingsChanged));
  }
  async function reconcile() {
    try {
      const current = await aiData(client.GET("/api/ai/instruction-proposals/{proposal_id}", {
        params: exact(proposal.id), cache: "no-store",
      }));
      publish(current); setHeld(false);
      setNotice(current.status === "pending" ? "Still pending. Review it before taking another action."
        : current.status === "conflict" ? "Custom instructions changed elsewhere. This proposal did not overwrite them."
          : `Saved proposal status: ${current.status}.`);
    } catch { setHeld(true); setNotice("Could not check the saved proposal. Nothing was retried."); }
  }
  async function run(action: "accept" | "dismiss" | "read") {
    if (lock.current) return;
    lock.current = true; busy(true); setNotice("");
    try {
      if (action === "read") { await reconcile(); return; }
      const params = exact(proposal.id);
      const result = await aiData(action === "accept" ? client.POST("/api/ai/instruction-proposals/{proposal_id}/accept", {
        params, body: text.trim() === proposal.proposed_instruction.trim() ? {} : { instruction: text.trim() },
      }) : client.POST("/api/ai/instruction-proposals/{proposal_id}/reject", { params, body: {} }));
      publish(result.proposal); setNotice(result.message); setHeld(false);
    } catch { setHeld(true); await reconcile(); }
    finally { lock.current = false; busy(false); }
  }

  return <article className="assistant-proposal-card" aria-label="Custom instruction proposal">
    <div className="assistant-proposal-heading"><strong>Custom instruction proposal</strong><small>{proposal.status}</small></div>
    <p className="muted">Saving applies this instruction to future conversations. Dismissing leaves settings unchanged.</p>
    {proposal.status === "pending" ? <>
      <label className="assistant-field">Proposed instruction<textarea rows={2} maxLength={4000} value={text}
        disabled={disabled || held} onChange={event => setText(event.currentTarget.value)} /></label>
      {text.trim() === proposal.proposed_instruction.trim() && <details><summary>Preview saved instructions</summary>
        <p className="assistant-instruction-text">{proposal.after_instructions}</p></details>}
      <div className="assistant-actions">
        <button type="button" disabled={disabled || held || !text.trim()} onClick={() => void run("accept")}>Save to custom instructions</button>
        <button type="button" disabled={disabled || held} onClick={() => void run("dismiss")}>Dismiss</button>
      </div>
    </> : <p className="assistant-instruction-text">{proposal.proposed_instruction}</p>}
    {held && <button type="button" disabled={disabled} onClick={() => void run("read")}>Recheck saved instruction proposal</button>}
    {proposal.status === "conflict" && <p><a href="/settings-preview?category=ai">Open AI behavior settings</a></p>}
    {notice && <p role="status">{notice}</p>}
  </article>;
}
