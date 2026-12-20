import type { Todo } from './types';

type Identity = Pick<Todo, 'id' | 'aliases'>;

export function todoNames(todo: Identity): string[] {
  return [todo.id, ...(todo.aliases ?? [])];
}

/** Only exact stored names are valid in durable references. */
export function namesTodo(todo: Identity, name: string): boolean {
  return todo.id === name || !!todo.aliases?.includes(name);
}

/** Never guess between two owners of an alias. Legacy duplicate IDs remain scoped. */
export function todoResolver(todos: Iterable<Identity>) {
  const targets = new Map<string, string>();
  for (const todo of todos) {
    for (const name of todoNames(todo)) {
      if (targets.has(name) && targets.get(name) !== todo.id) throw new Error('Ambiguous TODO ID or alias: ' + name);
      targets.set(name, todo.id);
    }
  }
  return (name: string) => targets.get(name) ?? name;
}
