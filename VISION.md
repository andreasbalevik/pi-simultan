# Vision: pi-simultan

## Problem

While Pi works on a task, you wait. New thoughts queue up, and by the time Pi receives them, the work has often gone too far to redirect easily.

## Goal

You can always give commands and never wait for one task to finish before sending the next.

- **Input stays free:** background work, follow-ups and handoffs never lock the chat or queue your messages. You can discuss, clarify or start and steer new tracks at any time.
- **Visible, separate tracks:** you always see which goals run in parallel and the status of each.
- **Decisions tied to the right worker:** every decision is clearly linked to the worker and track handling it, so you never answer the wrong task.
- **The coordinator filters the noise:** routine questions, checks and details that do not need your judgment are handled internally. Only real choices reach you.

## Experience

- **Simple and lightweight:** a small plugin that does a lot, without heavy processes, noise or unnecessary choices. It works out of the box and can be toggled without restart.
- **Three roles only:** `scout` (efficient, fast), `worker` (balanced implementer) and `advisor` (thorough, critical).
- **Scaled to the task:** small, clear tasks flow straight through. Larger or unclear goals are explored first, and a clear decision is raised to you before anything changes.
- **Coordinator as sparring partner and proxy:** not everything is delegated at once. The coordinator helps clarify your intent, pushes back with balance when evidence points to a simpler path, and adapts the workflow to the task.
- **Collaboration, not silos:** agents working at the same time share an overview of the whole and of each other, so parallel tasks pull in the same direction.
- **Clear questions without interruptions:** when a worker needs an important answer or a goal is ready to execute, you get a separate dialog for that specific item. It never mixes into the chat and never interrupts you mid-sentence.
- **Clean finish:** when a goal is complete, you get a short, honest summary of what was delivered, what is verified and what remains.

## Roles and skills

See [Roles](README.md#roles) for the working model. The coordinator owns the user's goal, even when each agent has finished its own task. Parallel changes need someone to check how the parts interact: a worker can integrate them, and an advisor can verify the result. Add a new role only when recurring problems need their own responsibility, different authority or different tools.

Use the principles to write short instructions, not as a reading list for each agent. Three questions help when a solution looks obvious:

- What did we observe, and what did we assume about the cause?
- What does unexpected resistance tell us about a guarantee we must keep?
- Who gets more work or risk if we simplify here?

Add a skill only to cover a concrete knowledge gap. We took guidance on shared code and regression tests from `balevikit-developer` and `balevikit-junit` in `copilot-skill`, and left language-specific examples and rules that roles already cover. Before expanding skill support, check whether agents use it and whether results improve. See [test plan and open findings](TESTING-RESULTS.md).

## Guiding principle

Never become a bureaucratic obstacle. Choose the simplest solution that gives overview, speed and quality, and prove its value in practice before adding features.
