/**
 * Leave planner: save the weekly timetable once, then see how leave dates affect each subject.
 */
const PLAN_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

Object.assign(AmritaAttendanceTracker.prototype, {
  async attachPlanner() {
    const box = document.createElement('div');
    box.className = 'planner';
    box.innerHTML = `
      <details class="plan-leave">
        <summary>Plan a leave</summary>
        <details class="plan-timetable">
          <summary>Weekly timetable (periods per day)</summary>
          <table></table>
          <button type="button" class="plan-save">Save timetable</button>
        </details>
        <div class="plan-dates">
          <label>From <input type="date" data-date="from"></label>
          <label>To <input type="date" data-date="to"></label>
        </div>
        <label><input type="checkbox" class="plan-others" checked> I attend all other classes until then</label>
        <button type="button" class="plan-calc">Calculate leave</button>
        <div class="plan-result" aria-live="polite"></div>
      </details>`;
    this.widget.querySelector('.widget-content').prepend(box);

    try {
      const saved = await chrome.storage.local.get(['timetable']);
      this.timetable = saved.timetable || {};
    } catch (error) {
      this.timetable = this.timetable || {};
    }

    box.querySelector('table').innerHTML =
      `<tr><th></th>${PLAN_DAYS.map(day => `<th>${day}</th>`).join('')}</tr>` +
      this.tableData.map((subject, row) => `
        <tr>
          <th title="${subject.courseName}">${subject.courseCode}</th>
          ${PLAN_DAYS.map((day, col) => `<td><input type="number" min="0" max="9" data-row="${row}" data-col="${col}"
            aria-label="${subject.courseCode} ${day}" value="${this.timetable[subject.className]?.[col] || ''}"></td>`).join('')}
        </tr>`).join('');
    box.querySelector('.plan-timetable').open = Object.keys(this.timetable).length === 0;

    box.addEventListener('input', (e) => {
      const { row, col } = e.target.dataset;
      if (row !== undefined) {
        const key = this.tableData[row].className;
        const week = this.timetable[key] || [0, 0, 0, 0, 0, 0];
        week[col] = Math.min(9, Math.max(0, parseInt(e.target.value, 10) || 0));
        this.timetable[key] = week;
        if (typeof chrome !== 'undefined' && chrome.storage) {
          chrome.storage.local.set({ timetable: this.timetable });
        }
      }
      // Inputs changed, so the old result no longer applies
      this.planShown = false;
      box.querySelector('.plan-save').textContent = 'Save timetable';
      this.renderPlan();
    });

    box.querySelector('.plan-save').addEventListener('click', async (e) => {
      try {
        await chrome.storage.local.set({ timetable: this.timetable });
        e.target.textContent = 'Saved ✓';
      } catch (error) {
        e.target.textContent = 'Could not save, try again';
      }
    });

    box.querySelector('.plan-calc').addEventListener('click', () => {
      this.planShown = true;
      this.renderPlan();
    });
    this.planShown = false;
    this.renderPlan();
  },

  renderPlan() {
    const box = this.widget.querySelector('.planner');
    if (!box) return;
    const output = box.querySelector('.plan-result');
    const readDate = (name) => {
      const value = box.querySelector(`[data-date="${name}"]`).value;
      return value ? new Date(`${value}T00:00:00`) : null;
    };

    if (!this.planShown) {
      output.textContent = 'Pick your dates, then press Calculate leave.';
      return;
    }

    const from = readDate('from');
    const to = readDate('to') || from;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    if (!from) {
      output.textContent = 'Pick a date to see the effect.';
      return;
    }
    if (from < today || to < from || (to - today) / 86400000 > 200) {
      output.textContent = 'Pick dates from today onwards, with "To" on or after "From".';
      return;
    }

    const attendOthers = box.querySelector('.plan-others').checked;
    const counts = this.tableData.map(() => ({ attend: 0, miss: 0 }));
    for (const date = new Date(today); date <= to; date.setDate(date.getDate() + 1)) {
      const onLeave = date >= from;
      // Today's other classes may already be on the portal, so don't add them again
      if (!onLeave && (!attendOthers || date.getTime() === today.getTime())) continue;
      const col = date.getDay() - 1; // Sunday gives -1, so it has no classes
      this.tableData.forEach((subject, i) => {
        const periods = this.timetable[subject.className]?.[col] || 0;
        counts[i][onLeave ? 'miss' : 'attend'] += periods;
      });
    }

    const target = this.MIN_ATTENDANCE;
    const rows = this.tableData.map((subject, i) => {
      const { attend, miss } = counts[i];
      const present = subject.present + subject.dutyLeave + (this.includeMedical ? subject.medical : 0);
      const after = ((present + attend) / (subject.total + attend + miss)) * 100;
      return `<div><b>${subject.courseCode}</b> ${miss ? `misses ${miss}` : 'no class missed'}: ${subject.percentage.toFixed(1)}% →
        <strong class="${after >= target ? 'ok' : 'low'}">${after.toFixed(1)}%</strong></div>`;
    }).join('');

    const nothingMissed = counts.every(count => count.miss === 0);
    output.innerHTML = (nothingMissed ? '<div>Your timetable has no classes on those dates.</div>' : '') + rows;
  }
});
