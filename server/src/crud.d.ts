import { type Task, type TaskView } from '@kaam/shared';
import { Hono } from 'hono';
import { type Store } from './store';
/** Every live row of every table as task views (shared buildViews). */
export declare function loadViews(store: Store, tasks?: Task[]): TaskView[];
export declare function taskViews(store: Store, tasks: Task[]): {
    id: string;
    title: string;
    listId: string;
    list: string;
    tags: string[];
    dueDate: string | null;
    dueTime: string | null;
    repeat: import("@kaam/shared").RepeatRule | null;
    reminder: string | null;
    notes: string;
    done: boolean;
    doneAt: string | null;
    createdAt: string;
    updatedAt: string;
    repeatOf: string | null;
    subtasks: {
        id: string;
        title: string;
        done: boolean;
        sort: number;
    }[];
}[];
export declare function liveTasks(store: Store): Task[];
export declare function crudRoutes(store: Store): Hono;
