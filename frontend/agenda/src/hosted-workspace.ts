const workspace = typeof document === "undefined" ? null : document.querySelector('meta[name="timetrace-workspace"]');
export const hostedTaskWorkspace = Boolean(workspace);
export const hostedTaskManagement = workspace?.getAttribute("content") === "hosted-task-create-read" &&
  document.querySelector('meta[name="timetrace-task-management"]')?.getAttribute("content") === "enabled";
export const taskManagementAvailable = !hostedTaskWorkspace || hostedTaskManagement;
