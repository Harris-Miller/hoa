import { ElicitationSummaryView } from './ElicitationSummaryView.tsx';

const meta = { title: 'Components/ElicitationSummaryView' };
export default meta;

export const States = () => (
  <ul className="flex max-w-xl list-none flex-col p-0">
    <ElicitationSummaryView
      item={{
        id: 'e1',
        kind: 'elicitation_summary',
        message: 'Questions',
        rows: [
          { caption: 'Library', label: 'Which library?', note: undefined, value: 'Atoms' },
          { caption: undefined, label: 'Extras', note: 'because it is small', value: 'Reducer, Context' },
          { caption: undefined, label: 'Token', note: undefined, value: '••••••' },
        ],
      }}
    />
    <ElicitationSummaryView
      item={{ id: 'e2', kind: 'elicitation_summary', message: 'Sign in to continue', rows: [] }}
    />
  </ul>
);
