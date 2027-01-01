
const $ = (id) => document.getElementById(id);

let backend = localStorage.getItem("autotube_backend") || "";
let selectedFile = null;

function toast(message) {
  const box = $("toast");
  if (box) {
    box.textContent = message;
    box.style.display = "block";
    setTimeout(() => {
      box.style.display = "none";
    }, 3500);
  } else {
    alert(message);
  }
}

function getBackend() {
  return backend.replace(/\/+$/, "");
}

function saveBackend() {
  const value = $("backend").value.trim().replace(/\/+$/, "");

  if (!value || !/^https:\/\/.+/i.test(value)) {
    toast("Please enter a valid HTTPS Backend URL.");
    return;
  }

  backend = value;
  localStorage.setItem("autotube_backend", backend);
  $("backend").value = backend;
  toast("Backend URL saved successfully!");
  checkConnection();
}

async function checkConnection() {
  if (!backend) return;

  try {
    const response = await fetch(getBackend() + "/api/youtube/status", {
      credentials: "include"
    });

    const data = await response.json();

    if (data.connected) {
      toast("YouTube connected: " + (data.channelTitle || "Connected"));
    }
  } catch (error) {
    console.log("Connection check:", error);
  }
}

function connectYouTube() {
  if (!backend) {
    toast("First save your Backend URL.");
    return;
  }

  window.location.href = getBackend() + "/auth/google";
}

$("save").addEventListener("click", saveBackend);

$("connect").addEventListener("click", connectYouTube);

$("video").addEventListener("change", (event) => {
  selectedFile = event.target.files[0] || null;

  $("fileName").textContent = selectedFile
    ? selectedFile.name
    : "No video selected";
});

$("upload").addEventListener("click", async () => {
  if (!backend) {
    toast("First save your Backend URL.");
    return;
  }

  if (!selectedFile) {
    toast("Please choose a video first.");
    return;
  }

  const formData = new FormData();

  formData.append("video", selectedFile);
  formData.append("title", $("title").value.trim() || "Untitled");
  formData.append("description", $("description").value);
  formData.append("tags", $("tags").value);
  formData.append("privacyStatus", $("visibility").value);

  $("upload").disabled = true;
  $("upload").textContent = "Uploading...";
  $("message").textContent = "Uploading your video. Please wait...";

  try {
    const response = await fetch(getBackend() + "/api/youtube/upload", {
      method: "POST",
      body: formData,
      credentials: "include"
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Upload failed");
    }

    $("message").textContent = "Video uploaded successfully!";
    toast("Upload completed!");

    const link = document.createElement("a");
    link.href = data.url;
    link.textContent = "Open uploaded YouTube video";
    link.target = "_blank";
    link.rel = "noopener";
    $("message").appendChild(document.createElement("br"));
    $("message").appendChild(link);

    selectedFile = null;
    $("video").value = "";
    $("fileName").textContent = "No video selected";

  } catch (error) {
    $("message").textContent = error.message;
    toast(error.message);
  } finally {
    $("upload").disabled = false;
    $("upload").textContent = "Upload video";
  }
});

if (backend) {
  $("backend").value = backend;
}

checkConnection();
