import { createRoot } from 'react-dom/client';
import { I18nProvider } from '../hooks/useI18n';
import { THEME_INIT_SCRIPT } from '../lib/theme';
import { TasksView } from '../components/tasks/TasksView';
import { ScheduledView } from '../components/scheduled/ScheduledView';
import { ArtifactsView } from '../components/artifacts/ArtifactsView';
import { refreshScheduledTasks } from '../hooks/useScheduledTasks';

window.eval(THEME_INIT_SCRIPT);
window.refreshTasks = refreshScheduledTasks;
const view = location.search.slice(1);
const sessions = ['Review release notes', 'Check translations', 'Export report', 'Sync assets', 'Publish docs', 'Draft outline'].map((name,i) => ({
  id: String(i), name, cwd: i === 1 ? '/projects/atlas' : '/projects/studio', modified: new Date(Date.now()-i*60000).toISOString(),
}));
const open = async id => { window.opened = id; return true; };
createRoot(document.getElementById('root')).render(<I18nProvider>
  <div className="app-shell" style={{height:'100dvh'}}>
    {view === 'tasks' ? <TasksView sessions={sessions} runningSessionIds={new Set(['0','1'])} focusWaiting waitingTasksKey="0" onOpenSession={open} />
      : view === 'scheduled' ? <ScheduledView projectRoots={[]} defaultCwd={null} onOpenSession={open} />
      : <ArtifactsView runningCount={0} onOpenInConversation={open} />}
  </div>
</I18nProvider>);
