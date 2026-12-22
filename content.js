/**
 * Amrita AttendEase - Content Script
 * Injected into the attendance page to scrape data and show floating widget
 */

class AmritaAttendanceTracker {
  constructor() {
    this.MIN_ATTENDANCE = 75;
    this.tableData = [];
    this.widget = null;
    this.isWidgetVisible = false;
    this.includeMedical = false; // Initialize medical leave toggle state
    this.widgetPosition = { x: 0, y: 0 };
    this.whatIf = {}; // What-if inputs per subject, kept while the page is open

    this.init();
  }

  init() {
    // console.log('[AttendEase] Content script initializing...');

    // Load preferences (medical toggle and min attendance) from storage
    this.loadPreferences().then(() => {
      // Start with immediate check
      this.startTableDetection();

      // Also set up a MutationObserver to watch for dynamic content loading
      this.setupMutationObserver();
    });
  }

  async loadPreferences() {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        const result = await chrome.storage.local.get(['includeMedical', 'minAttendance', 'widgetPosition']);
        this.includeMedical = result.includeMedical || false;
        this.MIN_ATTENDANCE = result.minAttendance || 75;

        // Set default position if not saved (Right side, slightly down)
        if (result.widgetPosition) {
          this.widgetPosition = result.widgetPosition;
        } else {
          this.widgetPosition = {
            x: Math.max(20, window.innerWidth - 440),
            y: 85
          };
        }
      }
    } catch (error) {
      console.error('[AttendEase] Failed to load preferences:', error);
      this.includeMedical = false;
      this.MIN_ATTENDANCE = 75;
      this.widgetPosition = { x: window.innerWidth - 440, y: 85 };
    }
  }

  async saveMLToggleState() {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        await chrome.storage.local.set({ includeMedical: this.includeMedical });
        // console.log('[AttendEase] Saved ML toggle state:', this.includeMedical);
      }
    } catch (error) {
      console.error('[AttendEase] Failed to save medical leave toggle state:', error);
    }
  }

  startTableDetection() {
    // Wait for table to load
    this.waitForTable().then(() => {
      // console.log('[AttendEase] Table found, scraping data...');
      this.scrapeAttendanceData();
      // console.log('[AttendEase] Data scraped:', this.tableData.length, 'subjects');
      this.createFloatingWidget();
      this.saveDataToStorage();
    }).catch(error => {
      console.error('[AttendEase] Error during initialization:', error);
      // Fallback: try again after a longer delay
      setTimeout(() => {
        // console.log('[AttendEase] Retrying after delay...');
        this.startTableDetection();
      }, 5000);
    });
  }

  setupMutationObserver() {
    // Watch for changes in the DOM that might indicate data loading
    const observer = new MutationObserver((mutations) => {
      let shouldCheck = false;

      mutations.forEach((mutation) => {
        if (mutation.type === 'childList' && mutation.addedNodes.length > 0) {
          // Check if any added nodes contain table data
          mutation.addedNodes.forEach((node) => {
            if (node.nodeType === 1) { // Element node
              if (node.tagName === 'TR' || node.querySelector('tr') ||
                node.tagName === 'TABLE' || node.querySelector('table')) {
                shouldCheck = true;
              }
            }
          });
        }
      });

      if (shouldCheck && this.tableData.length === 0) {
        // console.log('[AttendEase] DOM changes detected, checking for attendance data...');
        setTimeout(() => {
          this.checkAndUpdateData();
        }, 1000);
      }
    });

    // Start observing
    observer.observe(document.body, {
      childList: true,
      subtree: true
    });
  }

  checkAndUpdateData() {
    // Quick check if we now have data
    const table = document.getElementById('home_tab') ||
      document.querySelector('table[class*="attendance"]') ||
      document.querySelector('table.table') ||
      document.querySelector('.table-responsive table');

    if (table) {
      const rows = table.querySelectorAll('tr');
      const dataRows = Array.from(rows).filter((row, index) => {
        // Skip header row (index 0) and check if row has sufficient cells
        if (index === 0) return false;
        const cells = row.querySelectorAll('td, th');
        return cells.length >= 5;
      });

      if (dataRows.length > 0 && this.tableData.length === 0) {
        // console.log('[AttendEase] New data detected, processing...');
        this.scrapeAttendanceData();
        if (this.tableData.length > 0) {
          this.createFloatingWidget();
          this.saveDataToStorage();
        }
      }
    }
  }

  waitForTable() {
    return new Promise((resolve, reject) => {
      let attempts = 0;
      const maxAttempts = 40; // 20 seconds max (increased timeout)

      const checkTable = () => {
        attempts++;
        // console.log(`[AttendEase] Looking for table, attempt ${attempts}/${maxAttempts}`);

        // Try multiple possible table selectors
        let table = document.getElementById('home_tab');

        // If home_tab doesn't exist, try other common table IDs/classes
        if (!table) {
          table = document.querySelector('table[class*="attendance"]') ||
            document.querySelector('table.table') ||
            document.querySelector('.table-responsive table') ||
            document.querySelector('#attendance_table') ||
            document.querySelector('[id*="tab"] table');
        }

        // console.log('[AttendEase] Table element found:', !!table);

        if (table) {
          // Check for data rows - be more flexible about the structure
          // Amrita uses th elements for all cells, not just headers
          const rows = table.querySelectorAll('tr');
          const dataRows = Array.from(rows).filter((row, index) => {
            // Skip the first row (header) and check if row has sufficient cells
            if (index === 0) return false; // Skip header row
            const cells = row.querySelectorAll('td, th');
            return cells.length >= 5; // At least 5 columns for attendance data
          });

          // console.log('[AttendEase] Total rows found:', rows.length);
          // console.log('[AttendEase] Data rows with sufficient columns:', dataRows.length);

          if (dataRows.length > 0) {
            // console.log('[AttendEase] Table ready with data!');
            // Store the table reference for later use
            this.attendanceTable = table;
            resolve();
            return;
          }
        }

        if (attempts >= maxAttempts) {
          console.error('[AttendEase] Table not found after maximum attempts');
          // console.log('[AttendEase] Available tables on page:');
          const allTables = document.querySelectorAll('table');
          allTables.forEach((t, i) => {
            // console.log(`Table ${i + 1}:`, t.id || t.className || 'no id/class', 'rows:', t.querySelectorAll('tr').length);
          });
          reject(new Error('Table not found'));
          return;
        }

        setTimeout(checkTable, 500);
      };
      checkTable();
    });
  }

  scrapeAttendanceData() {
    // Use the table we found in waitForTable, or try to find it again
    const table = this.attendanceTable || document.getElementById('home_tab') ||
      document.querySelector('table[class*="attendance"]') ||
      document.querySelector('table.table') ||
      document.querySelector('.table-responsive table');

    if (!table) {
      console.error('[AttendEase] Table not found during scraping');
      return;
    }

    // console.log('[AttendEase] Using table:', table.id || table.className || 'unnamed table');

    // Get all rows - Amrita table structure has all rows directly under table
    const allRows = table.querySelectorAll('tr');

    // Skip the first row (header row) and process data rows
    const rows = Array.from(allRows).slice(1);

    // console.log('[AttendEase] Found', rows.length, 'data rows to process');

    this.tableData = [];

    rows.forEach((row, index) => {
      // Amrita uses th elements for all cells, not td
      const cells = row.querySelectorAll('th');
      // console.log(`[AttendEase] Row ${index + 1}: ${cells.length} cells`);

      if (cells.length < 9) {
        console.warn(`[AttendEase] Row ${index + 1} has insufficient cells (${cells.length}), skipping`);
        return;
      }

      // Log the cell contents to understand the structure
      // console.log(`[AttendEase] Row ${index + 1} cells:`, Array.from(cells).map((cell, i) => `${i}: "${cell.textContent.trim()}"`));

      // Based on the table structure:
      // 0: Sl No, 1: Class Name, 2: Course (Code<br>Name), 3: Faculty, 
      // 4: Total, 5: Present, 6: Duty Leave, 7: Absent, 8: Percentage, 9: Medical

      const slNo = cells[0].textContent.trim();
      const className = cells[1].textContent.trim();
      const courseInfo = cells[2].innerHTML; // Contains course code and name
      const faculty = cells[3].textContent.trim();
      const total = parseInt(cells[4].textContent.trim()) || 0;
      const present = parseInt(cells[5].textContent.trim()) || 0;
      const dutyLeave = parseInt(cells[6].textContent.trim()) || 0;
      const absent = parseInt(cells[7].textContent.trim()) || 0;
      const percentage = parseFloat(cells[8].textContent.trim()) || 0;
      const medical = parseInt(cells[9].textContent.trim()) || 0;

      // Extract course code and name from the course info cell
      let courseCode = '';
      let courseName = '';

      if (courseInfo.includes('<br>')) {
        const parts = courseInfo.split('<br>');
        courseCode = parts[0].trim();
        courseName = parts[1] ? parts[1].trim() : 'Unknown Course';
      } else {
        courseCode = courseInfo.replace(/<[^>]*>/g, '').trim();
        courseName = 'Unknown Course';
      }

      // Skip rows with zero total (like the LSE211-Grp1 row)
      if (total === 0) {
        // console.log(`[AttendEase] Skipping row ${index + 1}: ${courseCode} (zero total classes)`);
        return;
      }

      // Calculate effective attendance including medical leave if toggle is on
      const effectivePresent = present + dutyLeave + (this.includeMedical ? medical : 0);
      const effectiveAttendance = (effectivePresent / total) * 100;

      // Debug: Log the attendance calculation
      // console.log(`[AttendEase] ${courseCode}: Present=${present}, DutyLeave=${dutyLeave}, Medical=${medical}, Total=${total}, ML=${this.includeMedical}, Calculated=${effectiveAttendance.toFixed(1)}%`);

      const subjectData = {
        id: index,
        serialNumber: slNo,
        courseCode: courseCode.substring(0, 20),
        courseName: courseName.substring(0, 50),
        className,
        faculty,
        total,
        present,
        dutyLeave,
        absent,
        medical,
        percentage: effectiveAttendance,
        status: this.getStatus(effectiveAttendance),
        calculations: this.calculateScenarios(total, present, dutyLeave, medical, effectiveAttendance)
      };

      // console.log(`[AttendEase] Processed subject:`, subjectData);
      this.tableData.push(subjectData);
    });

    // console.log('[AttendEase] Final scraped data:', this.tableData);
  }

  calculateScenarios(total, present, dutyLeave, medical, currentPercentage) {
    const results = {};
    const effectivePresent = present + dutyLeave + (this.includeMedical ? medical : 0);

    // Safety check for edge cases
    if (total <= 0) {
      results.canBunk = 0;
      results.needToAttend = 0;
      results.message = 'No classes recorded';
      return results;
    }

    // Validate input data consistency
    if (effectivePresent > total) {
      console.warn(`[AttendEase] Data consistency check: Present=${present}, DutyLeave=${dutyLeave}, Medical=${medical}, Total=${total}`);
      results.canBunk = 0;
      results.needToAttend = 0;
      results.message = 'Data inconsistency detected';
      return results;
    }

    // Calculate actual percentage including medical leave if enabled
    const actualPercentage = (effectivePresent / total) * 100;

    if (actualPercentage >= this.MIN_ATTENDANCE) {
      // Calculate how many classes can be bunked while maintaining 75%
      let canBunk = 0;
      let testTotal = total;

      while (canBunk < 1000) { // Safety limit
        testTotal++; // Test bunking one more class
        const newPercentage = (effectivePresent / testTotal) * 100;

        if (newPercentage >= this.MIN_ATTENDANCE) {
          canBunk++;
        } else {
          break;
        }
      }

      results.canBunk = Math.max(0, canBunk);
      results.message = results.canBunk > 0
        ? `You can bunk ${results.canBunk} more classes and stay ≥75%`
        : 'Cannot bunk any more classes';
    } else {
      // Calculate how many classes needed to reach 75%
      let needToAttend = 0;
      let futureTotal = total;
      let futureEffectivePresent = effectivePresent;

      // Use mathematical approach for better accuracy
      const minAttendMath = Math.ceil((this.MIN_ATTENDANCE / 100 * total - effectivePresent) / (1 - this.MIN_ATTENDANCE / 100));

      // Use iterative approach for validation
      while ((futureEffectivePresent / futureTotal) * 100 < this.MIN_ATTENDANCE && needToAttend < 1000) {
        futureTotal++;
        futureEffectivePresent++; // Attending increases effective present
        needToAttend++;
      }

      // Use the more conservative result
      results.needToAttend = Math.max(needToAttend, minAttendMath, 0);
      results.message = `Attend ${results.needToAttend} consecutive classes to reach 75%`;
    }

    // Additional safety checks
    results.canBunk = Math.max(0, results.canBunk || 0);
    results.needToAttend = Math.max(0, results.needToAttend || 0);

    return results;
  }

  getStatus(percentage) {
    const warningThreshold = this.MIN_ATTENDANCE + 5;
    if (percentage >= warningThreshold) return 'safe';
    if (percentage >= this.MIN_ATTENDANCE) return 'warning';
    return 'danger';
  }

  getBunkContent(subject) {
    const canBunk = subject.calculations.canBunk;
    const needToAttend = subject.calculations.needToAttend;

    if (canBunk > 0) {
      const label = canBunk === 1 ? "class" : "classes";

      return `
      <div class="bunk-section">
        <div class="bunk-text-top">Go Bunk</div>
        <div class="bunk-number">${canBunk}</div>
        <div class="bunk-text-bottom">${label}</div>
      </div>
    `;
    }

    if (subject.status === "danger") {
      const label = needToAttend === 1 ? "class" : "classes";

      return `
      <div class="bunk-section">
        <div class="bunk-text-top">Attend</div>
        <div class="bunk-number">${needToAttend}</div>
        <div class="bunk-text-bottom">${label}</div>
      </div>
    `;
    }

    return `
    <div class="bunk-section">
      <div class="bunk-text-top">Can Bunk</div>
      <div class="bunk-number">0</div>
      <div class="bunk-text-bottom">classes</div>
    </div>
  `;
  }


  getWhatIfContent(subject) {
    const { attend = '', miss = '' } = this.whatIf[subject.serialNumber] || {};

    return `
      <div class="whatif" data-subject="${subject.serialNumber}">
        <label>Attend <input type="number" min="0" max="999" step="1" data-field="attend" value="${attend}" placeholder="0"></label>
        <label>Miss <input type="number" min="0" max="999" step="1" data-field="miss" value="${miss}" placeholder="0"></label>
        <output class="whatif-result">${this.getWhatIfResult(subject)}</output>
      </div>
    `;
  }

  getWhatIfResult(subject) {
    const entry = this.whatIf[subject.serialNumber] || {};
    const toCount = (value) => Math.min(999, Math.max(0, parseInt(value, 10) || 0));
    const attend = toCount(entry.attend);
    const miss = toCount(entry.miss);
    if (attend === 0 && miss === 0) return '';

    const present = subject.present + subject.dutyLeave +
      (this.includeMedical ? subject.medical : 0) + attend;
    const total = subject.total + attend + miss;
    const target = this.MIN_ATTENDANCE;
    const percentage = (present / total) * 100;

    let advice;
    if (percentage >= target) {
      const canBunk = Math.floor((present * 100) / target) - total;
      advice = `can bunk ${canBunk} more`;
    } else {
      const need = Math.ceil((target * total - 100 * present) / (100 - target));
      advice = `then attend ${need} to reach ${target}%`;
    }

    const state = percentage >= target ? 'ok' : 'low';
    return `<strong class="${state}">${present}/${total} = ${percentage.toFixed(1)}%</strong> <span>${advice}</span>`;
  }

  createFloatingWidget() {
    // Remove existing widget if any
    if (this.widget) {
      this.widget.remove();
    }

    this.widget = document.createElement('div');
    this.widget.id = 'amrita-attendance-widget';
    this.widget.className = 'amrita-widget hidden';

    this.widget.innerHTML = `
      <div class="widget-header">
        <div class="widget-title">
          <span class="widget-icon">AttendEase</span>
          <span class="divider">|</span>
          <svg class="github-icon" width="16" height="16" xmlns="http://www.w3.org/2000/svg" onclick="window.open('https://github.com/midhunann/AttendEase', '_blank')">
            <path fill-rule="evenodd" clip-rule="evenodd" d="M8 0C3.58 0 0 3.65 0 8.163c0 3.608 2.289 6.673 5.471 7.753.4.08.544-.176.544-.391 0-.19-.013-.84-.013-1.516-2.228.485-2.689-.976-2.689-.976-.357-.947-.89-1.198-.89-1.198-.726-.498.053-.498.053-.498.813.054 1.24.84 1.24.84.714 1.243 1.87.896 2.333.678.067-.528.28-.896.507-1.098-1.777-.189-3.646-.896-3.646-4.036 0-.896.318-1.626.826-2.195-.08-.203-.357-1.043.08-2.171 0 0 .677-.217 2.2.84.64-.176 1.327-.271 2.007-.271.677 0 1.366.095 2.007.271 1.523-1.057 2.2-.84 2.2-.84.437 1.128.16 1.968.08 2.171.508.569.826 1.299.826 2.195 0 3.14-1.869 3.833-3.656 4.036.294.257.544.744.544 1.516 0 1.098-.013 1.977-.013 2.248 0 .216.143.474.544.393C13.71 14.836 16 11.771 16 8.163 16 3.65 12.42 0 8 0z" fill="#fff"/>
          </svg>
        </div>
        <div class="widget-controls">
          <div class="min-attendance-container" title="Minimum Attendance Target">
            <select id="widget-min-attendance" class="min-attendance-select">
              <option value="75" style="color: #333;">75%</option>
              <option value="80" style="color: #333;">80%</option>
              <option value="85" style="color: #333;">85%</option>
              <option value="90" style="color: #333;">90%</option>
              <option value="95" style="color: #333;">95%</option>
            </select>
          </div>
          <div class="ml-toggle-container" title="Include Medical Leave">
            <input type="checkbox" id="ml-toggle" class="ml-toggle" ${this.includeMedical ? 'checked' : ''}>
            <label for="ml-toggle" class="ml-toggle-label">
              <span class="ml-text">ML</span>
            </label>
          </div>
          <button id="refresh-btn" class="control-btn" title="Refresh Data">↻</button>
          <button id="minimize-btn" class="control-btn" title="Minimize">−</button>
          <button id="close-btn" class="control-btn" title="Close">×</button>
        </div>
      </div>
      
      <div class="widget-content">
        <div class="subjects-list">
          ${this.generateSubjectCards()}
        </div>
      </div>
    `;

    document.body.appendChild(this.widget);    
    // Apply saved position before showing the widget
    this.applyWidgetPosition();
        this.attachEventListeners();
    this.attachPlanner();

    // Show widget after a brief delay
    setTimeout(() => {
      this.showWidget();
    }, 1000);
  }

  attachEventListeners() {
    const refreshBtn = this.widget.querySelector('#refresh-btn');
    const minimizeBtn = this.widget.querySelector('#minimize-btn');
    const closeBtn = this.widget.querySelector('#close-btn');
    const mlToggle = this.widget.querySelector('#ml-toggle');
    const minAttendanceSelect = this.widget.querySelector('#widget-min-attendance');

    // Ensure the toggle state is properly synchronized
    this.syncMLToggleState();

    if (minAttendanceSelect) {
      minAttendanceSelect.value = this.MIN_ATTENDANCE;
      minAttendanceSelect.addEventListener('change', async (e) => {
        const newMinAttendance = parseInt(e.target.value);
        this.MIN_ATTENDANCE = newMinAttendance;

        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
          await chrome.storage.local.set({ minAttendance: newMinAttendance });
        }

        this.updateWithTransition();
      });
    }

    mlToggle.addEventListener('change', async () => {
      this.includeMedical = mlToggle.checked;
      await this.saveMLToggleState();
      this.updateWithTransition();
    });

    refreshBtn.addEventListener('click', () => {
      this.updateWithTransition();
    });

    minimizeBtn.addEventListener('click', () => {
      this.widget.classList.toggle('minimized');
    });

    closeBtn.addEventListener('click', () => {
      this.hideWidget();
    });

    // Delegated, so it keeps working after the cards are re-rendered
    this.widget.addEventListener('input', (e) => {
      const box = e.target.closest('.whatif');
      if (!box) return;

      const key = box.dataset.subject;
      this.whatIf[key] = { ...this.whatIf[key], [e.target.dataset.field]: e.target.value };

      const subject = this.tableData.find(item => item.serialNumber === key);
      box.querySelector('.whatif-result').innerHTML = this.getWhatIfResult(subject);
    });

    this.makeDraggable();
  }

  makeDraggable() {
    const header = this.widget.querySelector('.widget-header');
    let isDragging = false;
    let currentX = this.widgetPosition.x;
    let currentY = this.widgetPosition.y;
    let initialX;
    let initialY;
    let xOffset = this.widgetPosition.x;
    let yOffset = this.widgetPosition.y;

    // Add visual feedback for draggable area
    header.style.cursor = 'move';

    header.addEventListener('mousedown', (e) => {
      // Don't start dragging if clicking on control buttons or GitHub icon
      if (e.target.classList.contains('control-btn') ||
        e.target.classList.contains('github-icon') ||
        e.target.closest('.github-icon')) return;

      initialX = e.clientX - xOffset;
      initialY = e.clientY - yOffset;

      if (e.target === header || header.contains(e.target)) {
        isDragging = true;
        header.style.cursor = 'grabbing';
        this.widget.style.zIndex = '1000000'; // Bring to front while dragging

        // Add dragging class for visual feedback
        this.widget.classList.add('dragging');
      }
    });

    document.addEventListener('mousemove', (e) => {
      if (isDragging) {
        e.preventDefault();
        currentX = e.clientX - initialX;
        currentY = e.clientY - initialY;

        // Keep widget within viewport bounds
        const rect = this.widget.getBoundingClientRect();
        const maxX = window.innerWidth - rect.width;
        // const maxY = window.innerHeight - rect.height; // Removed as per instruction

        currentX = Math.max(0, Math.min(currentX, maxX));
        currentY = Math.max(0, currentY); // Only clamp top, allow it to go down

        xOffset = currentX;
        yOffset = currentY;

        this.widget.style.transform = `translate3d(${currentX}px, ${currentY}px, 0)`;
      }
    });

    document.addEventListener('mouseup', () => {
      if (isDragging) {
        initialX = currentX;
        initialY = currentY;
        xOffset = currentX;
        yOffset = currentY;
        isDragging = false;
        header.style.cursor = 'move';
        this.widget.style.zIndex = '999999'; // Reset z-index

        // Remove dragging class
        this.widget.classList.remove('dragging');

        // Save position to storage for persistence
        this.widgetPosition = { x: currentX, y: currentY };
        this.saveWidgetPosition(currentX, currentY);
      }
    });
  }

  saveWidgetPosition(x, y) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({ widgetPosition: { x, y } });
    }
  }

  applyWidgetPosition() {
    if (this.widget && this.widgetPosition) {
      const { x, y } = this.widgetPosition;
      // Use setProperty with priority to override CSS !important if necessary
      this.widget.style.setProperty('transform', `translate3d(${x}px, ${y}px, 0)`, 'important');
    }
  }

  showWidget() {
    this.widget.classList.remove('hidden');
    this.isWidgetVisible = true;
  }

  hideWidget() {
    this.widget.classList.add('hidden');
    this.isWidgetVisible = false;
  }

  toggleWidget() {
    if (this.isWidgetVisible) {
      this.hideWidget();
    } else {
      this.showWidget();
    }
  }

  generateSubjectCards() {
    return this.tableData.map(subject => {
      const bunkContent = this.getBunkContent(subject);
      const attendance = subject.dutyLeave > 0 ?
        `${subject.present}+${subject.dutyLeave}${this.includeMedical && subject.medical > 0 ? '+' + subject.medical : ''}/${subject.total}` :
        `${subject.present}${this.includeMedical && subject.medical > 0 ? '+' + subject.medical : ''}/${subject.total}`;

      return `
        <div class="subject-card status-${subject.status}">
          <div class="subject-card-content">
            <div class="subject-left">
              <div class="course-code">${subject.serialNumber} | ${subject.courseCode}</div>
              <div class="course-name">${subject.courseName}</div>
              <div class="attendance-fraction">${attendance}</div>
              <div class="absent-count">${subject.absent} absent</div>
            </div>
            <div class="subject-right">
              ${bunkContent}
            </div>
          </div>
          ${this.getWhatIfContent(subject)}
          <div class="progress-bottom-border">
            <div class="progress-fill ${subject.status}" style="width: ${Math.min(subject.percentage, 100)}%"></div>
            <div class="progress-target" style="left: ${this.MIN_ATTENDANCE}%">
              <span style="position: absolute; top: -16px; left: -12px; font-size: 8px; color: #666; font-weight: 600; background: rgba(255,255,255,0.9); padding: 1px 3px; border-radius: 2px; box-shadow: 0 1px 3px rgba(0,0,0,0.1); white-space: nowrap;">${this.MIN_ATTENDANCE}%</span>
            </div>
            <div class="attendance-percentage-text ${subject.status}">${subject.percentage.toFixed(1)}%</div>
          </div>
        </div>
      `;
    }).join('');
  }

  updateWidgetContent() {
    const subjectsList = this.widget.querySelector('.subjects-list');
    if (!subjectsList) return;

    subjectsList.innerHTML = this.generateSubjectCards();
    this.renderPlan();
  }

  updateWithTransition() {
    const subjectsList = this.widget.querySelector('.subjects-list');
    if (!subjectsList) return;

    subjectsList.style.transition = 'opacity 0.3s ease';
    subjectsList.style.opacity = '0';

    setTimeout(() => {
      this.scrapeAttendanceData();
      this.updateWidgetContent();
      subjectsList.style.opacity = '1';
      this.saveDataToStorage();
    }, 300);
  }

  syncMLToggleState() {
    const mlToggle = this.widget.querySelector('#ml-toggle');
    if (mlToggle) {
      mlToggle.checked = this.includeMedical;
      // console.log('[AttendEase] Synchronized ML toggle state:', this.includeMedical);
    }
  }

  saveDataToStorage() {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({
        attendanceData: this.tableData,
        includeMedical: this.includeMedical,
        minAttendance: this.MIN_ATTENDANCE,
        lastUpdated: new Date().toISOString()
      });
    }
  }
}

// Initialize the tracker when page loads
let attendanceTracker;

function initializeTracker() {
  attendanceTracker = new AmritaAttendanceTracker();
  window.attendanceTracker = attendanceTracker;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeTracker);
} else {
  initializeTracker();
}

// Listen for messages from popup
if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    // console.log('[AttendEase] Received message:', request);

    if (request.action === 'getAttendanceData') {
      try {
        const tracker = window.attendanceTracker;
        const data = tracker ? tracker.tableData : [];
        // console.log('[AttendEase] Sending data to popup:', data.length, 'subjects');
        sendResponse({ data });
      } catch (error) {
        console.error('[AttendEase] Error getting attendance data:', error);
        sendResponse({ data: [] });
      }
    } else if (request.action === 'toggleWidget') {
      try {
        const tracker = window.attendanceTracker;
        if (tracker) {
          // console.log('[AttendEase] Toggling widget');
          tracker.toggleWidget();
        }
        sendResponse({ success: true });
      } catch (error) {
        console.error('[AttendEase] Error toggling widget:', error);
        sendResponse({ success: false });
      }
    }
    return true; // Keep the message channel open for async response
  });
}
