
const $ = id => document.getElementById(id);

const DEFAULT_BACKEND = "https://karmesh-autotube.onrender.com";

let backend = localStorage.getItem("autotube_backend") || DEFAULT_BACKEND;
let sessionId = localStorage.getItem("autotube_session") || "";
let selectedFile = null;
let analyzerFile = null;
let isUploading = false;
let isAnalyzing = false;

const CHUNK_SIZE = 5 * 1024 * 1024;
const MAX_RETRIES = 8;

function toast(message) {
  const box = $("toast");

  if (box) {
    box.textContent = message;
    box.style.display = "block";
    setTimeout(() => box.style.display = "none", 4000);
  } else {
    alert(message);
  }
}

function getBackend() {
  return backend.replace(/\/+$/, "");
}

function updateUploadButton() {
  if ($("upload")) {
    $("upload").disabled = isUploading || !sessionId || !selectedFile;
  }
}

function setStatus(connected, channelTitle = "") {
  $("status").textContent = connected
    ? "Connected: " + channelTitle
    : "Not connected";

  updateUploadButton();
}

function saveBackend() {
  const value = $("backend").value.trim().replace(/\/+$/, "");

  try {
    if (new URL(value).protocol !== "https:") throw new Error();

    backend = value;
    localStorage.setItem("autotube_backend", backend);

    toast("Backend URL saved!");
    checkConnection();
  } catch {
    toast("Enter a valid HTTPS backend URL.");
  }
}

function connectYouTube() {
  location.href = getBackend() + "/auth/google";
}

async function checkConnection() {
  if (!sessionId) {
    setStatus(false);
    return;
  }

  try {
    const response = await fetch(
      getBackend() + "/api/youtube/status",
      {
        headers: {
          "x-autotube-session": sessionId
        },
        cache: "no-store"
      }
    );

    const data = await response.json();

    if (response.ok && data.connected) {
      setStatus(true, data.channelTitle || "YouTube");
    } else {
      setStatus(false);
    }
  } catch (error) {
    console.error(error);
    setStatus(false);
  }
}

function handleGoogleCallback() {
  const params = new URLSearchParams(location.search);
  const newSession = params.get("session");

  if (params.get("youtube") === "connected" && newSession) {
    sessionId = newSession;

    localStorage.setItem("autotube_session", sessionId);

    history.replaceState({}, document.title, location.pathname);
    toast("YouTube connected successfully!");
  }
}

async function readJSON(response) {
  const raw = await response.text();

  try {
    return JSON.parse(raw);
  } catch {
    console.error("Server response:", raw);

    throw new Error(
      "Invalid server response. HTTP " + response.status
    );
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// AI CONTENT GENERATOR
async function generateAI() {
  const topic = $("aiTopic").value.trim();

  if (!sessionId) {
    toast("Connect YouTube first.");
    return;
  }

  if (!topic) {
    toast("Please enter your video topic.");
    $("aiTopic").focus();
    return;
  }

  const button = $("generateAI");

  button.disabled = true;
  button.textContent = "Generating...";
  $("aiMessage").textContent = "AI is preparing your content...";
  $("aiResults").style.display = "none";

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120000);

    let response;

    try {
      response = await fetch(getBackend() + "/api/ai/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-autotube-session": sessionId
        },
        body: JSON.stringify({
          topic,
          language: $("aiLanguage").value,
          type: $("aiType").value
        }),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeout);
    }

    const data = await readJSON(response);

    if (!response.ok || !data.ok) {
      throw new Error(data.error || "AI generation failed.");
    }

    $("aiTitles").replaceChildren();

    (data.titles || []).forEach((title, index) => {
      const button = document.createElement("button");

      button.type = "button";
      button.textContent = (index + 1) + ". " + title;

      button.addEventListener("click", () => {
        $("title").value = title;
        toast("Title selected!");
      });

      $("aiTitles").appendChild(button);
    });

    $("aiDescription").value = data.description || "";
    $("aiTags").value = (data.tags || []).join(", ");
    $("aiHashtags").value = (data.hashtags || []).join(" ");

    $("aiResults").style.display = "block";
    $("aiMessage").textContent = "AI content generated successfully!";

    toast("AI content ready!");

  } catch (error) {
    const message = error.name === "AbortError"
      ? "AI request timed out. Try again."
      : error.message;

    $("aiMessage").textContent = message;
    toast(message);

    console.error("AI error:", error);

  } finally {
    button.disabled = false;
    button.textContent = "✨ Generate with AI";
  }
}

// COPY CONTENT
async function copyField(id) {
  const value = $(id).value;

  if (!value) {
    toast("Nothing to copy.");
    return;
  }

  try {
    await navigator.clipboard.writeText(value);
    toast("Copied successfully!");
  } catch {
    $(id).select();
    document.execCommand("copy");
    toast("Copied!");
  }
}

function useAIContent() {
  $("description").value = $("aiDescription").value;
  $("tags").value = $("aiTags").value;

  toast("AI content added to upload form!");
}

// AI VIDEO ANALYZER
async function analyzeVideo() {
  if (isAnalyzing) return;

  if (!analyzerFile) {
    toast("Please select a video first.");
    return;
  }

  if (!sessionId) {
    toast("Connect YouTube first.");
    return;
  }

  const button = $("analyzeVideo");

  isAnalyzing = true;
  button.disabled = true;
  button.textContent = "Analyzing video...";

  $("analyzerMessage").textContent = "AI is analyzing your video...";
  $("analyzerResults").style.display = "none";

  try {
    const formData = new FormData();

    formData.append("video", analyzerFile);
    formData.append("language", $("analyzerLanguage").value);
    formData.append("type", $("analyzerType").value);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 600000);

    let response;

    try {
      response = await fetch(
        getBackend() + "/api/ai/analyze",
        {
          method: "POST",
          headers: {
            "x-autotube-session": sessionId
          },
          body: formData,
          signal: controller.signal
        }
      );
    } finally {
      clearTimeout(timeout);
    }

    const data = await readJSON(response);

    if (!response.ok || !data.ok) {
      throw new Error(data.error || "Video analysis failed.");
    }

    $("analyzerSummary").value = data.summary || "";

    $("analyzerTitles").replaceChildren();

    (data.titles || []).forEach((title, index) => {
      const titleButton = document.createElement("button");

      titleButton.type = "button";
      titleButton.textContent = (index + 1) + ". " + title;

      titleButton.addEventListener("click", () => {
        $("title").value = title;
        toast("Video title selected!");
      });

      $("analyzerTitles").appendChild(titleButton);
    });

    $("analyzerDescription").value = data.description || "";
    $("analyzerTags").value = (data.tags || []).join(", ");
    $("analyzerHashtags").value = (data.hashtags || []).join(" ");

    $("analyzerResults").style.display = "block";
    $("analyzerMessage").textContent = "Video analyzed successfully!";

    toast("AI Video Analysis completed!");

  } catch (error) {
    const message = error.name === "AbortError"
      ? "Video analysis timed out."
      : error.message;

    $("analyzerMessage").textContent = message;
    toast(message);

    console.error("Analyzer error:", error);

  } finally {
    isAnalyzing = false;
    button.disabled = false;
    button.textContent = "🔍 Analyze Video with AI";
  }
}

function useAnalyzerContent() {
  $("description").value = $("analyzerDescription").value;
  $("tags").value = $("analyzerTags").value;

  toast("Analyzed content added to upload form!");
}

// RESUMABLE UPLOAD HELPERS
async function apiJSON(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "x-autotube-session": sessionId,
      ...(options.headers || {})
    }
  });

  const data = await readJSON(response);

  if (!response.ok || data.ok === false) {
    const error = new Error(
      data.error || "Upload request failed."
    );

    error.status = response.status;
    error.data = data;

    throw error;
  }

  return data;
}

async function retryRequest(callback, label) {
  let lastError;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await callback();
    } catch (error) {
      lastError = error;

      if (error.status === 400 ||
          error.status === 401 ||
          error.status === 404 ||
          error.status === 413) {
        throw error;
      }

      if (attempt === MAX_RETRIES) break;

      const delay = Math.min(2000 * attempt, 10000);

      $("message").textContent =
        label + " connection interrupted. Retrying " +
        attempt + "/" + MAX_RETRIES + "...";

      toast("Connection interrupted. Retrying upload...");

      await sleep(delay);
    }
  }

  throw lastError || new Error("Upload failed after retries.");
}

async function uploadVideo() {
  if (isUploading) return;

  if (!sessionId || !selectedFile) {
    toast("Connect YouTube and select a video first.");
    return;
  }

  const title = $("title").value.trim();

  if (!title) {
    toast("Enter video title first.");
    return;
  }

  if (selectedFile.size > 256 * 1024 * 1024) {
    toast("Maximum video size is 256 MB.");
    return;
  }

  isUploading = true;
  updateUploadButton();

  const button = $("upload");
  button.textContent = "Preparing upload...";

  let uploadId = null;

  try {
    $("message").textContent = "Starting resumable upload...";

    const start = await apiJSON(
      getBackend() + "/api/youtube/upload/start",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          size: selectedFile.size,
          title,
          description: $("description").value,
          tags: $("tags").value,
          privacyStatus: $("visibility").value
        })
      }
    );

    uploadId = start.uploadId;

    if (!uploadId) {
      throw new Error("Upload session was not created.");
    }

    let offset = Number(start.received || 0);
    const chunkSize = Number(start.chunkSize || CHUNK_SIZE);

    while (offset < selectedFile.size) {
      const end = Math.min(offset + chunkSize, selectedFile.size);
      const chunk = selectedFile.slice(offset, end);

      button.textContent =
        "Uploading " +
        Math.round(offset / selectedFile.size * 100) +
        "%...";

      try {
        const data = await retryRequest(
          () => apiJSON(
            getBackend() +
            "/api/youtube/upload/chunk/" + uploadId,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/octet-stream",
                "x-upload-offset": String(offset)
              },
              body: chunk
            }
          ),
          "Video upload"
        );

        offset = Number(data.received);

      } catch (error) {
        if (error.status === 409 && error.data?.received !== undefined) {
          offset = Number(error.data.received);
          continue;
        }

        throw error;
      }

      const percent = Math.round(offset / selectedFile.size * 100);

      button.textContent = "Uploading " + percent + "%...";
      $("message").textContent =
        "Video uploading: " + percent + "%";
    }

    button.textContent = "Publishing on YouTube...";
    $("message").textContent =
      "Video received. Sending to YouTube...";

    const result = await retryRequest(
      () => apiJSON(
        getBackend() +
        "/api/youtube/upload/" + uploadId + "/finish",
        {
          method: "POST"
        }
      ),
      "YouTube publishing"
    );

    $("message").textContent = "Video uploaded successfully! ";

    const link = document.createElement("a");

    link.href = result.url;
    link.textContent = "Watch on YouTube";
    link.target = "_blank";
    link.rel = "noopener noreferrer";

    $("message").appendChild(link);

    selectedFile = null;
    $("video").value = "";
    $("filename").textContent = "No video selected";
    $("count").textContent = "0 videos";

    toast("YouTube upload successful!");

  } catch (error) {
    console.error("UPLOAD ERROR:", error);

    $("message").textContent =
      error.message || "Video upload failed.";

    toast(error.message || "Video upload failed.");

    if (uploadId) {
      $("message").textContent +=
        " Upload session: " + uploadId +
        ". Do not start another upload until this one is checked.";
    }

  } finally {
    isUploading = false;
    button.textContent = "Upload video";
    updateUploadButton();
  }
}

// APPLICATION START
document.addEventListener("DOMContentLoaded", () => {
  $("backend").value = backend;

  $("save").addEventListener("click", saveBackend);
  $("connect").addEventListener("click", connectYouTube);
  $("upload").addEventListener("click", uploadVideo);
  $("generateAI").addEventListener("click", generateAI);

  $("copyDescription").addEventListener("click", () => {
    copyField("aiDescription");
  });

  $("copyTags").addEventListener("click", () => {
    copyField("aiTags");
  });

  $("copyHashtags").addEventListener("click", () => {
    copyField("aiHashtags");
  });

  $("video").addEventListener("change", event => {
    selectedFile = event.target.files[0] || null;

    $("filename").textContent = selectedFile
      ? selectedFile.name
      : "No video selected";

    $("count").textContent = selectedFile ? "1 video" : "0 videos";

    updateUploadButton();
  });

  $("analyzerVideo").addEventListener("change", event => {
    analyzerFile = event.target.files[0] || null;

    $("analyzerFilename").textContent = analyzerFile
      ? analyzerFile.name
      : "No video selected";

    $("analyzerMessage").textContent = analyzerFile
      ? "Video selected. Ready to analyze."
      : "Choose a video to begin analysis.";

    $("analyzerResults").style.display = "none";
  });

  $("analyzeVideo").addEventListener("click", analyzeVideo);

  $("copyAnalyzerDescription").addEventListener("click", () => {
    copyField("analyzerDescription");
  });

  $("copyAnalyzerTags").addEventListener("click", () => {
    copyField("analyzerTags");
  });

  $("useAnalyzerContent").addEventListener("click", useAnalyzerContent);

  const useButton = document.createElement("button");

  useButton.textContent = "Use AI Content in Upload Form";
  useButton.type = "button";
  useButton.addEventListener("click", useAIContent);

  $("aiResults").appendChild(useButton);

  handleGoogleCallback();
  checkConnection();
});
