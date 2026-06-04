// Application Controller for Kuwait & GCC Job Market Visualizer

document.addEventListener("DOMContentLoaded", () => {
  // Navigation tabs toggle
  const navTabs = document.querySelectorAll(".nav-tab");
  const viewSections = document.querySelectorAll(".view-section");
  
  navTabs.forEach(tab => {
    tab.addEventListener("click", () => {
      navTabs.forEach(t => t.classList.remove("active"));
      viewSections.forEach(s => s.classList.remove("active"));
      
      tab.classList.add("active");
      const targetView = document.getElementById(tab.dataset.view);
      targetView.classList.add("active");
      
      if (tab.dataset.view === "dashboard-view") {
        // Redraw canvas if switching to dashboard
        resizeCanvas();
      }
    });
  });

  // State Management
  let currentLayer = "exposure"; // exposure, kuwaiti, expat, pay, education
  let searchQuery = "";
  let activeCategories = new Set(Object.keys(JOB_CATEGORIES));
  let canvasLayoutNodes = [];
  let hoveredNode = null;

  // DOM Elements
  const canvas = document.getElementById("treemapCanvas");
  const ctx = canvas.getContext("2d");
  const searchInput = document.getElementById("searchJobs");
  const layerButtons = document.querySelectorAll(".layer-btn");
  const legendLow = document.getElementById("legendLow");
  const legendHigh = document.getElementById("legendHigh");
  const legendBar = document.getElementById("legendBar");
  const tooltip = document.getElementById("tooltip");
  
  // Analytics Elements
  const statTotalJobs = document.getElementById("statTotalJobs");
  const statAvgPay = document.getElementById("statAvgPay");
  const statKuwaitiPct = document.getElementById("statKuwaitiPct");
  const statAvgExposure = document.getElementById("statAvgExposure");
  const categoryLegendContainer = document.getElementById("categoryLegend");

  // Format Helper
  function formatNumber(num) {
    if (num >= 1000000) return (num / 1000000).toFixed(2) + "M";
    if (num >= 1000) return (num / 1000).toFixed(0) + "k";
    return num;
  }

  // Set up Legend Gradients
  function updateLegend() {
    if (currentLayer === "exposure") {
      legendLow.textContent = "Low Exposure (0)";
      legendHigh.textContent = "High Exposure (10)";
      legendBar.style.background = "linear-gradient(to right, var(--expo-0), var(--expo-5), var(--expo-10))";
    } else if (currentLayer === "kuwaiti") {
      legendLow.textContent = "Low Share (0%)";
      legendHigh.textContent = "Kuwaiti Dominant (100%)";
      legendBar.style.background = "linear-gradient(to right, #121220, #00b0ff, #00e5ff)";
    } else if (currentLayer === "expat") {
      legendLow.textContent = "Low Share (0%)";
      legendHigh.textContent = "Expat Dominant (100%)";
      legendBar.style.background = "linear-gradient(to right, #121220, #ff5722, #ff9100)";
    } else if (currentLayer === "pay") {
      legendLow.textContent = "140 KWD";
      legendHigh.textContent = "3,500+ KWD";
      legendBar.style.background = "linear-gradient(to right, #1a0033, #7c4dff, #ff9100, #ffffff)";
    } else if (currentLayer === "education") {
      legendLow.textContent = "Primary / None";
      legendHigh.textContent = "Master's & PhD";
      legendBar.style.background = "linear-gradient(to right, #4caf50, #00bcd4, #9c27b0, #ff4081)";
    }
  }

  // Get color for a job node based on current layer
  function getNodeColor(job) {
    if (currentLayer === "exposure") {
      const exp = job.aiExposure;
      if (exp <= 5) {
        // Interpolate between Green (expo-0) and Yellow (expo-5)
        const t = exp / 5;
        return interpolateColors("#10b981", "#f59e0b", t);
      } else {
        // Interpolate between Yellow and Red
        const t = (exp - 5) / 5;
        return interpolateColors("#f59e0b", "#ef4444", t);
      }
    } else if (currentLayer === "kuwaiti") {
      const share = job.kuwaitiShare / 100;
      return interpolateColors("#121220", "#00b0ff", share);
    } else if (currentLayer === "expat") {
      const expatShare = (100 - job.kuwaitiShare) / 100;
      return interpolateColors("#121220", "#ff5722", expatShare);
    } else if (currentLayer === "pay") {
      // Map pay logarithmically or linearly from 140 to 3500
      const minPay = 140;
      const maxPay = 3500;
      const t = Math.max(0, Math.min(1, (job.medianPayKWD - minPay) / (maxPay - minPay)));
      
      if (t < 0.3) {
        return interpolateColors("#1a0b2e", "#512da8", t / 0.3);
      } else if (t < 0.7) {
        return interpolateColors("#512da8", "#ff9100", (t - 0.3) / 0.4);
      } else {
        return interpolateColors("#ff9100", "#ffffff", (t - 0.7) / 0.3);
      }
    } else if (currentLayer === "education") {
      const eduColors = {
        "Primary/None": "#4caf50",
        "High School": "#009688",
        "Diploma": "#00bcd4",
        "Bachelor's Degree": "#9c27b0",
        "Master's/PhD": "#ff4081"
      };
      return eduColors[job.education] || "#607d8b";
    }
    return "#333";
  }

  function interpolateColors(color1, color2, factor) {
    // Basic hex interpolation helper
    const c1 = parseHex(color1);
    const c2 = parseHex(color2);
    
    const r = Math.round(c1.r + factor * (c2.r - c1.r));
    const g = Math.round(c1.g + factor * (c2.g - c1.g));
    const b = Math.round(c1.b + factor * (c2.b - c1.b));
    
    return `rgb(${r}, ${g}, ${b})`;
  }

  function parseHex(hex) {
    // Handles #fff and #ffffff formats
    let c = hex.substring(1);
    if (c.length === 3) {
      c = c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
    }
    const num = parseInt(c, 16);
    return {
      r: (num >> 16) & 255,
      g: (num >> 8) & 255,
      b: num & 255
    };
  }

  // Filter and Layout Data
  function getFilteredJobs() {
    return OCCUPATIONS_DATA.filter(job => {
      const matchesSearch = job.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
                            job.rationale.toLowerCase().includes(searchQuery.toLowerCase());
      const matchesCategory = activeCategories.has(job.category);
      return matchesSearch && matchesCategory;
    });
  }

  // BSP Treemap Algorithm (Recursive partitioning)
  function computeTreemapLayout(items, x, y, width, height) {
    if (items.length === 0) return [];
    
    const totalJobs = items.reduce((sum, item) => sum + item.jobsKuwait, 0);
    
    function layout(nodes, rx, ry, rw, rh) {
      if (nodes.length === 0) return [];
      if (nodes.length === 1) {
        return [{ job: nodes[0], x: rx, y: ry, w: rw, h: rh }];
      }
      
      let sumWeight = nodes.reduce((sum, n) => sum + n.jobsKuwait, 0);
      let accumulated = 0;
      let splitIdx = 1;
      let minDiff = Infinity;
      
      for (let i = 0; i < nodes.length - 1; i++) {
        accumulated += nodes[i].jobsKuwait;
        let diff = Math.abs(accumulated - (sumWeight - accumulated));
        if (diff < minDiff) {
          minDiff = diff;
          splitIdx = i + 1;
        }
      }
      
      const leftNodes = nodes.slice(0, splitIdx);
      const rightNodes = nodes.slice(splitIdx);
      const leftWeight = leftNodes.reduce((sum, n) => sum + n.jobsKuwait, 0);
      
      let results = [];
      if (rw >= rh) {
        // Horizontal division
        const splitWidth = rw * (leftWeight / sumWeight);
        results = results.concat(layout(leftNodes, rx, ry, splitWidth, rh));
        results = results.concat(layout(rightNodes, rx + splitWidth, ry, rw - splitWidth, rh));
      } else {
        // Vertical division
        const splitHeight = rh * (leftWeight / sumWeight);
        results = results.concat(layout(leftNodes, rx, ry, rw, splitHeight));
        results = results.concat(layout(rightNodes, rx, ry + splitHeight, rw, rh - splitHeight));
      }
      return results;
    }
    
    // Sort items descending by job count to optimize layout squariness
    const sortedItems = [...items].sort((a, b) => b.jobsKuwait - a.jobsKuwait);
    return layout(sortedItems, x, y, width, height);
  }

  // Draw Treemap inside canvas
  function drawTreemap() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    const scale = window.devicePixelRatio || 1;
    const drawWidth = canvas.width / scale;
    const drawHeight = canvas.height / scale;
    
    const filteredJobs = getFilteredJobs();
    
    // Save layout nodes globally for hover detection
    canvasLayoutNodes = computeTreemapLayout(filteredJobs, 0, 0, drawWidth, drawHeight);
    
    canvasLayoutNodes.forEach(node => {
      const isHovered = hoveredNode && hoveredNode.job.title === node.job.title;
      
      // Draw background
      ctx.fillStyle = getNodeColor(node.job);
      ctx.fillRect(node.x, node.y, node.w, node.h);
      
      // Draw border
      ctx.strokeStyle = isHovered ? "#fff" : "rgba(7, 7, 10, 0.4)";
      ctx.lineWidth = isHovered ? 2 : 1;
      ctx.strokeRect(node.x, node.y, node.w, node.h);
      
      // Text rendering for larger blocks
      if (node.w > 65 && node.h > 35) {
        ctx.fillStyle = getTextColorForBackground(ctx.fillStyle);
        ctx.font = `600 ${Math.max(10, Math.min(14, node.w / 10))}px 'Outfit', -apple-system, sans-serif`;
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        
        const padding = 8;
        const textX = node.x + padding;
        const textY = node.y + padding;
        
        // Truncate title text to fit cell width
        const titleText = truncateText(node.job.title, node.w - padding * 2, ctx.font);
        ctx.fillText(titleText, textX, textY);
        
        // Draw job count text underneath
        if (node.h > 50) {
          ctx.font = `500 ${Math.max(9, Math.min(11, node.w / 12))}px 'JetBrains Mono', monospace`;
          ctx.fillStyle = getTextColorForBackground(ctx.fillStyle, true);
          ctx.fillText(formatNumber(node.job.jobsKuwait) + " jobs", textX, textY + 18);
        }
      }
    });
  }

  function getTextColorForBackground(bgRgb, isMuted = false) {
    // Determine whether white or black text is readable on the background color
    const match = bgRgb.match(/\d+/g);
    if (!match) return "#fff";
    
    const r = parseInt(match[0]);
    const g = parseInt(match[1]);
    const b = parseInt(match[2]);
    
    const brightness = (r * 299 + g * 587 + b * 114) / 1000;
    if (brightness > 160) {
      return isMuted ? "rgba(0,0,0,0.6)" : "#0f0f15";
    }
    return isMuted ? "rgba(255,255,255,0.6)" : "#ffffff";
  }

  function truncateText(text, maxWidth, font) {
    ctx.font = font;
    if (ctx.measureText(text).width <= maxWidth) return text;
    
    let truncated = text;
    while (truncated.length > 0 && ctx.measureText(truncated + "...").width > maxWidth) {
      truncated = truncated.slice(0, -1);
    }
    return truncated + "...";
  }

  // Update Dynamic Statistics cards
  function updateAnalytics() {
    const jobsList = getFilteredJobs();
    
    const totalJobs = jobsList.reduce((sum, j) => sum + j.jobsKuwait, 0);
    const avgPay = jobsList.length ? Math.round(jobsList.reduce((sum, j) => sum + (j.medianPayKWD * j.jobsKuwait), 0) / totalJobs) : 0;
    const kuwaitiPct = totalJobs ? Math.round(jobsList.reduce((sum, j) => sum + (j.kuwaitiShare * j.jobsKuwait), 0) / totalJobs) : 0;
    const avgExposure = totalJobs ? (jobsList.reduce((sum, j) => sum + (j.aiExposure * j.jobsKuwait), 0) / totalJobs).toFixed(1) : "0.0";
    
    statTotalJobs.textContent = formatNumber(totalJobs);
    statAvgPay.textContent = avgPay + " KWD";
    statKuwaitiPct.textContent = kuwaitiPct + "%";
    statAvgExposure.textContent = avgExposure;
  }

  // Build the Dynamic Sidebar Category Legend
  function buildCategoryLegend() {
    categoryLegendContainer.innerHTML = "";
    
    Object.keys(JOB_CATEGORIES).forEach(catKey => {
      const cat = JOB_CATEGORIES[catKey];
      const count = OCCUPATIONS_DATA.filter(j => j.category === catKey).reduce((s, j) => s + j.jobsKuwait, 0);
      
      const item = document.createElement("div");
      item.className = "category-item";
      if (!activeCategories.has(catKey)) {
        item.classList.add("disabled");
      }
      
      item.innerHTML = `
        <div class="category-label">
          <span class="color-dot" style="background-color: ${cat.color}"></span>
          <span>${cat.name}</span>
        </div>
        <span class="category-count">${formatNumber(count)}</span>
      `;
      
      item.addEventListener("click", () => {
        if (activeCategories.has(catKey)) {
          activeCategories.delete(catKey);
        } else {
          activeCategories.add(catKey);
        }
        item.classList.toggle("disabled");
        drawTreemap();
        updateAnalytics();
      });
      
      categoryLegendContainer.appendChild(item);
    });
  }

  // Resize canvas for high density displays
  function resizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.parentNode.getBoundingClientRect();
    
    canvas.width = rect.width * dpr;
    canvas.height = Math.max(480, window.innerHeight - 300) * dpr;
    canvas.style.width = rect.width + "px";
    canvas.style.height = Math.max(480, window.innerHeight - 300) + "px";
    
    ctx.scale(dpr, dpr);
    drawTreemap();
  }

  // Interactive Layer Switcher
  layerButtons.forEach(btn => {
    btn.addEventListener("click", () => {
      layerButtons.forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      
      currentLayer = btn.dataset.mode;
      updateLegend();
      drawTreemap();
    });
  });

  // Search input matching
  searchInput.addEventListener("input", (e) => {
    searchQuery = e.target.value;
    drawTreemap();
    updateAnalytics();
  });

  // Tooltip tracking logic
  function showTooltip(e, node) {
    const job = node.job;
    const rect = canvas.getBoundingClientRect();
    const tooltipX = e.clientX + 15;
    const tooltipY = e.clientY + 15;
    
    tooltip.innerHTML = `
      <div class="tt-header">
        <div class="tt-title">${job.title}</div>
        <div class="tt-category" style="color: ${JOB_CATEGORIES[job.category].color}">
          ${JOB_CATEGORIES[job.category].name}
        </div>
      </div>
      
      <div class="tt-metric-row">
        <span class="tt-metric-label">Kuwait Workforce Size:</span>
        <span class="tt-metric-value">${job.jobsKuwait.toLocaleString()}</span>
      </div>
      <div class="tt-metric-row">
        <span class="tt-metric-label">Kuwaiti Citizens:</span>
        <span class="tt-metric-value">${job.kuwaitiShare}% (${Math.round(job.jobsKuwait * (job.kuwaitiShare / 100)).toLocaleString()})</span>
      </div>
      <div class="tt-metric-row">
        <span class="tt-metric-label">Expatriate Workers:</span>
        <span class="tt-metric-value">${100 - job.kuwaitiShare}% (${Math.round(job.jobsKuwait * ((100 - job.kuwaitiShare) / 100)).toLocaleString()})</span>
      </div>
      <div class="tt-metric-row">
        <span class="tt-metric-label">Median Monthly Pay:</span>
        <span class="tt-metric-value">${job.medianPayKWD} KWD</span>
      </div>
      <div class="tt-metric-row">
        <span class="tt-metric-label">Education Standard:</span>
        <span class="tt-metric-value">${job.education}</span>
      </div>
      
      <div style="margin-top: 10px; font-weight: 700; font-size: 11px; color: var(--text-muted); text-transform: uppercase;">
        Digital AI Exposure: ${job.aiExposure} / 10
      </div>
      <div class="tt-exposure-meter">
        <div class="tt-exposure-fill" style="width: ${job.aiExposure * 10}%; background-color: ${getNodeColor(job)}"></div>
      </div>
      
      <div class="tt-rationale">
        <div class="tt-transition-header">Transition Outlook</div>
        <div style="font-weight: 600; color: #fff; margin-bottom: 4px;">5-Yr: ${job.outlook5Yr} | 10-Yr: ${job.outlook10Yr}</div>
        ${job.rationale}
      </div>
    `;
    
    tooltip.style.left = `${tooltipX}px`;
    tooltip.style.top = `${tooltipY}px`;
    tooltip.classList.add("visible");
  }

  canvas.addEventListener("mousemove", (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    
    let foundNode = null;
    for (const node of canvasLayoutNodes) {
      if (x >= node.x && x <= node.x + node.w && y >= node.y && y <= node.y + node.h) {
        foundNode = node;
        break;
      }
    }
    
    if (foundNode) {
      if (!hoveredNode || hoveredNode.job.title !== foundNode.job.title) {
        hoveredNode = foundNode;
        drawTreemap();
      }
      showTooltip(e, foundNode);
    } else {
      if (hoveredNode) {
        hoveredNode = null;
        drawTreemap();
      }
      tooltip.classList.remove("visible");
    }
  });

  canvas.addEventListener("mouseleave", () => {
    if (hoveredNode) {
      hoveredNode = null;
      drawTreemap();
    }
    tooltip.classList.remove("visible");
  });

  // Presentation Slider Controls
  let currentSlide = 0;
  const slides = document.querySelectorAll(".slide");
  const indicatorsContainer = document.querySelector(".slide-indicators");
  const prevBtn = document.getElementById("prevSlide");
  const nextBtn = document.getElementById("nextSlide");
  const slideNumText = document.getElementById("slideNum");

  function initSlides() {
    indicatorsContainer.innerHTML = "";
    slides.forEach((slide, idx) => {
      const ind = document.createElement("div");
      ind.className = `indicator ${idx === 0 ? 'active' : ''}`;
      ind.addEventListener("click", () => showSlide(idx));
      indicatorsContainer.appendChild(ind);
    });
    showSlide(0);
  }

  function showSlide(idx) {
    if (idx < 0 || idx >= slides.length) return;
    slides[currentSlide].classList.remove("active");
    currentSlide = idx;
    slides[currentSlide].classList.add("active");
    
    // Update indicators
    const inds = document.querySelectorAll(".indicator");
    inds.forEach((ind, i) => {
      ind.classList.toggle("active", i === currentSlide);
    });
    
    slideNumText.textContent = `${currentSlide + 1} of ${slides.length}`;
  }

  prevBtn.addEventListener("click", () => {
    showSlide(currentSlide - 1);
  });

  nextBtn.addEventListener("click", () => {
    showSlide(currentSlide + 1);
  });

  // Keyboard Navigation for Slides
  document.addEventListener("keydown", (e) => {
    // Only trigger if presentation section is visible
    const isPresentationActive = document.getElementById("presentation-view").classList.contains("active");
    if (!isPresentationActive) return;
    
    if (e.key === "ArrowLeft") {
      showSlide(currentSlide - 1);
    } else if (e.key === "ArrowRight") {
      showSlide(currentSlide + 1);
    }
  });

  // Startup Actions
  window.addEventListener("resize", resizeCanvas);
  updateLegend();
  buildCategoryLegend();
  
  // Use setTimeout to ensure styles are applied and dimensions are calculated after DOM layout
  setTimeout(() => {
    resizeCanvas();
    updateAnalytics();
  }, 50);
  
  initSlides();
});
