/**
 * Where starting, steering and listing tasks exists: the chat's session
 * alone. A task reports to its chat, and there are no tasks within a task; it
 * may read what another of the chat's tasks did (`task.log`).
 */
export const TASKS_ARE_THE_CHATS = {
  roleRefusal:
    "you are a task the chat started, and the chat alone starts and steers tasks. Do your assignment here, and say in your report what is left.",
  roles: ["chat"],
} as const;
