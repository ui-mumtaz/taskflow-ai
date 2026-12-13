export interface Task {
  id: string;
  title: string;
  notes: string;
  done: boolean;
  createdAt: number; // a timestamp: survives JSON.stringify / JSON.parse unchanged
}

/** What the add and edit forms work on. */
export interface TaskDraft {
  title: string;
  notes: string;
}
