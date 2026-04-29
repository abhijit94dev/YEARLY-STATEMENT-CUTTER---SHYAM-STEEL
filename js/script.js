"use strict";

const SECRET_PIN = "128910920";
const PDFJS_WORKER_SRC = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js";

const securityOverlay = document.getElementById("security-overlay");
const mainApp = document.getElementById("main-app");
const pinInput = document.getElementById("pin-input");
const unlockBtn = document.getElementById("unlock-btn");
const pinError = document.getElementById("pin-error");
const fileInput = document.getElementById("pdf-upload");
const dropZone = document.getElementById("drop-zone");
const processBtn = document.getElementById("process-btn");
const statusDiv = document.getElementById("status");
const outputList = document.getElementById("output-list");
const modeToggle = document.getElementById("mode-toggle");
const fileListDisplay = document.getElementById("file-list-display");
const singleLabel = document.getElementById("single-label");
const multiLabel = document.getElementById("multi-label");

let selectedFiles = [];

function unlockApp() {
    const enteredPin = pinInput.value;

    if (enteredPin === SECRET_PIN) {
        securityOverlay.style.display = "none";
        mainApp.style.display = "flex";
        document.body.style.overflow = "auto";
        return;
    }

    pinError.style.display = "block";
    pinInput.value = "";
}

function showStatus(message, type) {
    statusDiv.style.display = "block";
    statusDiv.className = type;
    statusDiv.innerText = message;
}

function cleanFilename(name) {
    return name.replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, " ").trim();
}

function updateModeLabels(isMultiMode) {
    singleLabel.classList.toggle("mode-label-active", !isMultiMode);
    multiLabel.classList.toggle("mode-label-active", isMultiMode);
}

function updateFileDisplay() {
    if (selectedFiles.length > 0) {
        const text = selectedFiles.length === 1
            ? `Selected: ${selectedFiles[0].name}`
            : `Selected ${selectedFiles.length} files`;

        fileListDisplay.innerText = text;
        fileListDisplay.style.display = "block";
        processBtn.disabled = false;
        showStatus("Ready to process.", "success");
        return;
    }

    fileListDisplay.style.display = "none";
    processBtn.disabled = true;
}

function handleFiles(files) {
    if (!files || files.length === 0) return;

    const validFiles = Array.from(files).filter((file) => file.type === "application/pdf");

    if (validFiles.length === 0) {
        showStatus("Please select valid PDF files.", "error");
        return;
    }

    selectedFiles = modeToggle.checked ? validFiles : [validFiles[0]];
    updateFileDisplay();
}

function readFileAsArrayBuffer(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsArrayBuffer(file);
    });
}

function createOutputItem(baseFileName, fileName, startPage, endPage) {
    const item = document.createElement("li");
    const source = document.createElement("strong");
    const file = document.createElement("span");
    const pages = document.createElement("span");

    source.textContent = `Folder: ${baseFileName}`;
    file.className = "output-file-name";
    file.textContent = `PDF: ${fileName}`;
    pages.className = "output-pages";
    pages.textContent = `Pages: ${startPage} to ${endPage}`;

    item.append(source, document.createElement("br"), file, document.createElement("br"), pages);
    return item;
}

async function extractDealersFromPdf(pdfDocument) {
    const dealersData = [];
    const totalPages = pdfDocument.numPages;
    let currentDealerName = null;
    let currentStartPage = 1;

    for (let currentPageIdx = 1; currentPageIdx <= totalPages; currentPageIdx++) {
        const page = await pdfDocument.getPage(currentPageIdx);
        const textContent = await page.getTextContent();
        const textItems = textContent.items.map((item) => item.str.trim());

        let foundTo = false;
        const nameParts = [];
        let pageStartsNewDealer = false;

        for (let i = 0; i < textItems.length; i++) {
            const text = textItems[i];
            if (!text || text === "The following table:" || text === ',"' || text === '"' || text === '",') continue;

            if (text === "To,") {
                foundTo = true;
                continue;
            }

            if (foundTo) {
                if (
                    text === "From," ||
                    text.startsWith("P.O.") ||
                    text.startsWith("DIST.") ||
                    text.startsWith("Dear Sir") ||
                    text.includes("7331")
                ) {
                    break;
                }

                nameParts.push(text);

                if (text.match(/-\d{6}/)) {
                    pageStartsNewDealer = true;
                    break;
                }
            }
        }

        if (pageStartsNewDealer && nameParts.length > 0) {
            const extractedDealerName = cleanFilename(nameParts.join(" "));

            if (currentDealerName !== null) {
                dealersData.push({
                    name: currentDealerName,
                    startPage: currentStartPage,
                    endPage: currentPageIdx - 1,
                });
            }

            currentDealerName = extractedDealerName;
            currentStartPage = currentPageIdx;
        }
    }

    if (currentDealerName !== null) {
        dealersData.push({
            name: currentDealerName,
            startPage: currentStartPage,
            endPage: totalPages,
        });
    }

    return dealersData;
}

async function addSplitFilesToZip(zip, file, fileIndex) {
    const baseFileName = cleanFilename(file.name.replace(/\.[^/.]+$/, ""));
    const currentFolder = zip.folder(baseFileName);

    showStatus(`Analyzing file ${fileIndex + 1} of ${selectedFiles.length}: ${file.name}...`, "info");

    const arrayBuffer = await readFileAsArrayBuffer(file);
    const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
    const pdfDocument = await loadingTask.promise;
    const dealersData = await extractDealersFromPdf(pdfDocument);

    showStatus(`Found ${dealersData.length} dealers in ${file.name}. Splitting...`, "info");

    const sourcePdf = await PDFLib.PDFDocument.load(arrayBuffer);

    for (let i = 0; i < dealersData.length; i++) {
        const data = dealersData[i];
        const newPdf = await PDFLib.PDFDocument.create();
        const pageIndices = [];

        for (let pageNumber = data.startPage; pageNumber <= data.endPage; pageNumber++) {
            pageIndices.push(pageNumber - 1);
        }

        const copiedPages = await newPdf.copyPages(sourcePdf, pageIndices);
        copiedPages.forEach((page) => newPdf.addPage(page));

        const pdfBytes = await newPdf.save();
        const fileName = `${data.name}.pdf`;

        currentFolder.file(fileName, pdfBytes);
        outputList.appendChild(createOutputItem(baseFileName, fileName, data.startPage, data.endPage));
    }

    return dealersData.length;
}

async function processSelectedFiles() {
    if (selectedFiles.length === 0) return;

    processBtn.disabled = true;
    outputList.innerHTML = "";

    const zip = new JSZip();
    let totalSplitFiles = 0;

    try {
        for (let fileIndex = 0; fileIndex < selectedFiles.length; fileIndex++) {
            totalSplitFiles += await addSplitFilesToZip(zip, selectedFiles[fileIndex], fileIndex);
        }

        showStatus("Creating Final Organized Zip Archive...", "info");

        const zipName = selectedFiles.length === 1
            ? selectedFiles[0].name.replace(/\.[^/.]+$/, "") + ".zip"
            : "Split_Ledgers_Organized.zip";

        const content = await zip.generateAsync({ type: "blob" });
        saveAs(content, zipName);
        showStatus(`Success! Generated ${totalSplitFiles} files organized into folders.`, "success");
    } catch (error) {
        console.error(error);
        showStatus("Error processing PDF. Check console for details.", "error");
    } finally {
        processBtn.disabled = false;
    }
}

function openFilePicker() {
    fileInput.click();
}

function handleDropZoneKeydown(event) {
    if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openFilePicker();
    }
}

function initializeApp() {
    pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_SRC;

    unlockBtn.addEventListener("click", unlockApp);
    pinInput.addEventListener("keypress", (event) => {
        if (event.key === "Enter") unlockApp();
    });

    modeToggle.addEventListener("change", (event) => {
        const isMultiMode = event.target.checked;
        fileInput.multiple = isMultiMode;
        selectedFiles = [];
        updateModeLabels(isMultiMode);
        updateFileDisplay();
    });

    dropZone.addEventListener("click", openFilePicker);
    dropZone.addEventListener("keydown", handleDropZoneKeydown);
    dropZone.addEventListener("dragover", (event) => {
        event.preventDefault();
        dropZone.classList.add("dragover");
    });
    dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
    dropZone.addEventListener("drop", (event) => {
        event.preventDefault();
        dropZone.classList.remove("dragover");
        handleFiles(event.dataTransfer.files);
    });

    fileInput.addEventListener("change", (event) => handleFiles(event.target.files));
    processBtn.addEventListener("click", processSelectedFiles);
}

initializeApp();
