# MediListen 🩺

跨平台臨床看診語音輔助系統（支援 **macOS** 與 **Windows**）：  
監聽醫師與病患的交談（支援 **國語／普通話、台語／閩南語、英文醫學名詞混合**），自動轉譯成 **英文對話逐字稿（區分 Doctor / Patient）** 與 **標準英文 SOAP 病歷**，並可一鍵複製或自動寫入看診系統（EMR / HIS）游標所在欄位。

---

## 核心功能

1. **高相容性診間錄音（免安裝 FFmpeg）**
   - 瀏覽器內建 16kHz Mono PCM WAV 錄音器、即時音量波形顯示、暫停／繼續、麥克風切換與音檔上傳。
   - 可選配即時字幕草稿預覽（Web Speech API），錄音結束後由高準確度模型產出完整英文病歷。
   - 快捷鍵：`Alt + R` 快速開始／結束監聽。

2. **支援切換：本機離線模式 vs. 雲端 API**
   - **☁️ Google Gemini API（推薦）**：原生直接聽音檔，對 **國語＋台語＋英文醫學名詞** 混合看診的辨識與翻譯表現最佳，單次請求即可產出英文對話逐字稿與 SOAP 病歷。
   - **☁️ OpenAI / 相容雲端 API**：使用 Whisper (`whisper-1` / `gpt-4o-transcribe`) + GPT (`gpt-4o-mini` / `gpt-4o`)。
   - **🔒 本機離線模式（100% 隱私、資料不外傳）**：支援 `whisper.cpp` 伺服器、`faster-whisper-server` 或內建 `scripts/local_whisper.py` + 本機 `Ollama` / `LM Studio`。
   - **🧪 範例測試模式**：免 API 金鑰、免模型，按下「試跑範例」即可立即體驗完整英文 SOAP 與寫入看診系統流程。

3. **專為臨床病歷設計的輸出與 EMR 寫入**
   - **英文逐字稿**：自動標註 `Doctor` / `Patient` / `Caregiver`。
   - **可編輯英文 SOAP 病歷**：提供一般內科／家醫科、小兒科、急診、外科／骨科、身心科模板，並附參考 ICD-10-CM 代碼（點擊複製）。
   - **多種寫入看診系統方式**：
     - **一鍵複製**：複製完整 SOAP（支援標準格式、`[S][O][A][P]`、`S:/O:/A:/P:`）或個別複製 S / O / A / P。
     - **⚡ 自動寫入看診系統**：倒數 3 秒讓您點選看診系統輸入框，自動貼上（macOS `Cmd+V` / Windows `Ctrl+V`）或模擬鍵盤逐字輸入（適用禁止貼上的舊型 HIS）。
     - **🗂️ 分欄填入（S → Tab → O → Tab → A → Tab → P）**：針對將 S、O、A、P 分成四個獨立文字框的醫院看診系統，點選 S 欄位後自動以 `Tab` 依序填完四欄。

---

## 快速啟動（免 `npm install` 零依賴）

只需安裝 **Node.js 18+**（macOS / Windows 皆可）。

### 方法一：終端機啟動
```bash
npm start
```
啟動後開啟瀏覽器前往：`http://127.0.0.1:8765`

### 方法二：雙擊啟動
- **macOS**：雙擊 `start-mac.command`
- **Windows**：雙擊 `start-windows.bat`

---

## 模式設定指南

打開網頁右上角 **「⚙️ 設定」** 即可切換與設定（設定儲存在本機 `data/settings.json`，亦可使用 `.env`）：

### A. Google Gemini 雲端模式（中／台／英混合最推薦）
1. 取得 [Google AI Studio API Key](https://aistudio.google.com/apikey)。
2. 在設定中選擇 `Google Gemini API`，貼上 API Key，模型建議使用 `gemini-2.5-flash` 或 `gemini-2.5-pro`。

### B. 本機離線模式（最高隱私，零資料外傳）
需要兩個本機元件：**本機 Whisper（語音轉文字）** + **本機 Ollama（整理成英文與 SOAP）**。

1. **安裝並啟動 Ollama**（[ollama.com](https://ollama.com)）：
   ```bash
   ollama pull qwen2.5:7b
   ollama serve
   ```
2. **啟動本機 Whisper（二選一）**：
   - **選項 1：whisper.cpp 伺服器（速度快，推薦）**
     ```bash
     # 下載 large-v3 模型（對國語與台語支援較佳）
     whisper-server -m ggml-large-v3.bin --host 127.0.0.1 --port 8080
     ```
     在 MediListen 設定中選擇 `HTTP 伺服器`，位址填 `http://127.0.0.1:8080/inference`。
   - **選項 2：使用內建 Python `faster-whisper` 腳本**
     ```bash
     pip install faster-whisper
     ```
     在 MediListen 設定中將本機 Whisper 執行方式改為 `內建 Python 腳本 (scripts/local_whisper.py)`。

---

## 看診系統（EMR）自動寫入權限說明

- **macOS**：首次使用「⚡ 自動寫入看診系統」或「🗂️ 分欄填入」時，請至 **系統設定 → 隱私權與安全性 → 輔助使用（Accessibility）**，勾選允許您的終端機（Terminal / iTerm）或 Node 控制電腦。
- **Windows**：一般情況可直接使用；若醫院看診系統是以「系統管理員身分」執行，請對 `start-windows.bat` 右鍵「以系統管理員身分執行」。
- 若醫院 HIS 欄位禁止 `Ctrl+V` / `Cmd+V`，請於設定中將寫入方式切換為 **「模擬鍵盤逐字輸入」**。

---

## 醫療隱私與臨床安全提醒

- MediListen 預設僅綁定本機 `127.0.0.1`，且預設不保存原始錄音檔。
- 若使用雲端模式，建議勿於欄位中輸入病患真實姓名、病歷號或身分證字號；如機構規範要求完全離線，請使用 **本機離線模式** 並可視需求於設定中關閉「本機保留看診紀錄」。
- AI 產生之英文逐字稿、SOAP 病歷與 ICD-10 建議皆為**輔助草稿**，寫入正式病歷前請務必由醫師審核確認。

---

## 執行自動化測試

```bash
npm test
```
