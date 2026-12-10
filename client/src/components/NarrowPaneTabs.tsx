import { useTranslation } from 'react-i18next';
import { ListTodo, ScrollText, Sparkles } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { formatNarrowLogBadge, type NarrowPaneTab } from '@/utils/narrowLayout';

interface NarrowPaneTabsProps {
  activeTab: NarrowPaneTab;
  onChange: (tab: NarrowPaneTab) => void;
}

/**
 * 窄屏侧边副屏模式下的顶部视图切换栏。
 * 独立订阅格式化后的日志角标字符串，避免桌面端或日志超过 99 条后触发 App 整树重渲染。
 */
export function NarrowPaneTabs({ activeTab, onChange }: NarrowPaneTabsProps) {
  const { t } = useTranslation();
  const narrowLogBadge = useAppStore((state) =>
    formatNarrowLogBadge(
      state.activeInstanceId ? state.instanceLogs[state.activeInstanceId]?.length ?? 0 : 0,
    ),
  );

  const tabs: Array<{
    id: NarrowPaneTab;
    label: string;
    Icon: typeof ListTodo;
    badge?: string | null;
  }> = [
    { id: 'tasks', label: t('taskList.title'), Icon: ListTodo },
    { id: 'logs', label: t('logs.title'), Icon: ScrollText, badge: narrowLogBadge },
    { id: 'assist', label: t('quickAssist.title'), Icon: Sparkles },
  ];

  return (
    <div className="grid grid-cols-3 gap-1 pb-2" role="group" aria-label={t('taskList.title')}>
      {tabs.map(({ id, label, Icon, badge }) => {
        const active = activeTab === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(id)}
            className={`flex min-w-0 items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              active
                ? 'bg-accent/15 text-accent ring-1 ring-inset ring-accent/40'
                : 'bg-bg-secondary text-text-secondary hover:bg-bg-hover hover:text-text-primary'
            }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{label}</span>
            {badge && (
              <span className="shrink-0 rounded-full bg-accent/20 px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-accent">
                {badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
