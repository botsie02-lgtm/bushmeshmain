export class SerialTaskQueue {
  private tail: Promise<void> = Promise.resolve();
  private generation = 0;
  private outstanding = 0;

  isIdle(): boolean {return this.outstanding === 0;}
  hasWaitingWork(): boolean {return this.outstanding > 1;}

  enqueue<T>(label: string, task: () => Promise<T>): Promise<T> {
    const generation = this.generation;
    this.outstanding += 1;

    const result = this.tail.then(async () => {
      if (generation !== this.generation) {
        throw new Error(`${label} cancelled.`);
      }

      return task();
    }).finally(() => {this.outstanding -= 1;});

    this.tail = result.then(
      () => undefined,
      () => undefined,
    );

    return result;
  }

  cancelPending(): void {
    this.generation += 1;
  }
}
