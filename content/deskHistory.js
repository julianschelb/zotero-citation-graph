/* Per-tab Desk undo. Store only the changed fields, in the same UTF-16 units
 * used by saved Desk state. Switching views keeps this history alive. */
(function () {
	"use strict";

	const MAX_STEPS = 40;
	const MAX_LENGTH = 8 * 1024 * 1024;

	class DeskHistory {
		snapshots = [];
		length = 0;

		record(desk, fields) {
			const snapshot = {};
			for (const field of fields.length ? fields : ["links"]) {
				snapshot[field] = desk[field] ?? null;
			}

			// A move should never undo a later page turn or PDF replacement.
			if (snapshot.cards) {
				const positions = Object.entries(snapshot.cards).map(([key, { x, y, fresh }]) => [key, { x, y, fresh }]);
				snapshot.cards = Object.fromEntries(positions);
			}

			// Always keep the latest edit, even for an unusually large note.
			const json = JSON.stringify(snapshot);
			this.snapshots.push(json);
			this.length += json.length;
			while (this.snapshots.length > MAX_STEPS || (this.length > MAX_LENGTH && this.snapshots.length > 1)) {
				this.length -= this.snapshots.shift().length;
			}
		}

		canUndo() {
			return this.snapshots.length > 0;
		}

		undo(desk) {
			const previous = this.snapshots.pop();
			if (!previous) return false;
			this.length -= previous.length;

			// A library refresh may have deleted a paper since this move.
			const { cards, ...fields } = JSON.parse(previous);
			for (const [key, position] of Object.entries(cards || {})) {
				const card = desk.cards[key];
				if (!card) continue;
				card.x = position.x;
				card.y = position.y;
				if (position.fresh) card.fresh = true;
				else delete card.fresh;
			}
			Object.assign(desk, fields);
			return true;
		}
	}

	window.CGDeskHistory = DeskHistory;
})();
