// AI 6.3: the app on GitHub Pages (ui-mumtaz.github.io/taskflow-ai/). Pages serves only files, so the API and the
// AI server run on Render, and this build calls them by their full address. The deploy workflow replaces BACKEND
// with the repository variable BACKEND_URL when it is set.
const BACKEND = 'https://taskflow-ai.onrender.com';

export const environment = {
  production: true,
  apiUrl: `${BACKEND}/api`,
  aiUrl: `${BACKEND}/ai`,
  demoUsers: false, // AI 6.3: the login page's demo hint
  logRequests: false,
};
