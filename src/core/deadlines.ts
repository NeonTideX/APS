/** Earliest deadline wins. Resolve simultaneous deadlines by task priority. */
type Deadline = { nextRun: number; priority: number };
const before = (a: Deadline, b: Deadline) =>
    a.nextRun < b.nextRun || (a.nextRun === b.nextRun && a.priority > b.priority);

export class DeadlineQueue<T extends Deadline> {
    private items: T[] = [];
    get length() {
        return this.items.length;
    }
    peek() {
        return this.items[0] as T | undefined;
    }
    clear() {
        this.items.length = 0;
    }
    rebuild(items: Iterable<T>, eligible: (item: T) => boolean) {
        this.clear();
        for (const item of items) if (eligible(item)) this.items.push(item);
        for (let i = (this.length >> 1) - 1; i >= 0; i--) this.down(i);
    }
    push(item: T) {
        let index = this.items.length;
        this.items.push(item);
        while (index > 0) {
            const parent = (index - 1) >> 1;
            if (!before(item, this.items[parent])) break;
            this.items[index] = this.items[parent];
            index = parent;
        }
        this.items[index] = item;
    }
    takeDue(now: number): T | undefined {
        const first = this.peek();
        if (!first || first.nextRun > now) return;
        const last = this.items.pop()!;
        if (this.items.length) {
            this.items[0] = last;
            this.down(0);
        }
        return first;
    }
    private down(index: number) {
        const item = this.items[index];
        while (index * 2 + 1 < this.length) {
            let next = index * 2 + 1;
            if (next + 1 < this.length && before(this.items[next + 1], this.items[next])) next++;
            if (!before(this.items[next], item)) break;
            this.items[index] = this.items[next];
            index = next;
        }
        this.items[index] = item;
    }
}
