import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { ID, ISODate } from '@kaam/shared';
import { PhoneShell } from '../../app/PhoneShell';
import { Fab } from '../../components';
import { AddSheet, type AddPreset } from './AddSheet';
import { TaskSheet } from './TaskSheet';
import { ToastRegion } from './Toasts';

interface PhoneActions {
  openTask: (id: ID) => void;
  openAdd: (preset?: AddPreset) => void;
}
const Ctx = createContext<PhoneActions | null>(null);

/** Opens the task sheet / add sheet from anywhere inside a phone screen. Stable between renders. */
export function usePhoneActions(): PhoneActions {
  const v = useContext(Ctx);
  if (!v) throw new Error('usePhoneActions must be used inside <PhoneFrame>');
  return v;
}

export interface PhoneFrameProps {
  children: ReactNode;
  /** The Add button: its accessible name and the preset the Add sheet opens with. Omit for no button. */
  fab?: { label: string; date?: ISODate | null; listId?: ID };
  /** false for the Filter screen, which has its own bottom bar. */
  tabBar?: boolean;
}

/** The phone shell plus the sheets and toast region every phone screen shares. */
export function PhoneFrame({ children, fab, tabBar = true }: PhoneFrameProps) {
  const [taskId, setTaskId] = useState<ID | null>(null);
  const [add, setAdd] = useState<AddPreset | null>(null);
  const openTask = useCallback((id: ID) => setTaskId(id), []);
  const openAdd = useCallback((preset?: AddPreset) => setAdd(preset ?? {}), []);
  const actions = useMemo(() => ({ openTask, openAdd }), [openTask, openAdd]);
  return (
    <Ctx.Provider value={actions}>
      <PhoneShell
        scroll={false}
        tabBar={tabBar}
        fab={
          fab ? (
            <Fab
              aria-label={fab.label}
              onClick={() =>
                openAdd({
                  ...(fab.date ? { date: fab.date } : {}),
                  ...(fab.listId ? { listId: fab.listId } : {}),
                })
              }
            />
          ) : undefined
        }
      >
        {children}
      </PhoneShell>
      <ToastRegion lift={tabBar} />
      {taskId && <TaskSheet id={taskId} onClose={() => setTaskId(null)} />}
      {add && <AddSheet preset={add} onClose={() => setAdd(null)} />}
    </Ctx.Provider>
  );
}
