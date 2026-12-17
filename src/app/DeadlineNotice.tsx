"use client";

import { useEffect, useRef } from "react";
import { getSupabase } from "./lib/supabase";
import styles from "./DeadlineNotice.module.css";

const cutoff = Date.parse("2027-01-06T00:00:00+01:00");

export function DeadlineNotice() {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element || Date.now() >= cutoff) return;
    let active = true;
    let key = "";
    function dismiss() {
      if (active && key) {
        try { sessionStorage.setItem(key, "1"); } catch { /* Storage may be disabled. */ }
      }
    }
    element.addEventListener("close", dismiss);
    void getSupabase()?.auth.getSession().then(({ data: { session } }) => {
      if (!active || !session || Date.now() >= cutoff) return;
      key = "nv-jan5-" + session.user.id + "-" + session.user.last_sign_in_at;
      try { if (sessionStorage.getItem(key)) return; } catch { /* Show the notice anyway. */ }
      element.showModal();
    });
    return () => {
      active = false;
      element.removeEventListener("close", dismiss);
      element.close();
    };
  }, []);
  return <dialog ref={dialog} className={styles.notice} aria-labelledby="deadline-heading">
    <strong>NaijaVision · Submission deadline</strong>
    <h2 id="deadline-heading">Please submit by January 5, 2027</h2>
    <p>Complete and submit your recordings, corrections and assigned reviews by <b>11:59 PM Nigerian time (WAT) on Tuesday, January 5</b>.</p>
    <p>After the deadline, we’ll stop accepting submissions and temporarily close the platform to finish processing payments and prepare for the next phase.</p>
    <p>If you have no pending tasks, you’re all set. Thank you for contributing to NaijaVision.</p>
    <form method="dialog"><button className="primary">Got it</button></form>
  </dialog>;
}
