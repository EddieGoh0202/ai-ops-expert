"""用系统 SAPI 生成一段中文参考音频，供音色克隆冒烟测试。"""
import sys
import win32com.client

TEXT = "我是360情报卫士的讲解员，接下来为您演示舆情监测的完整流程。"
OUT = sys.argv[1] if len(sys.argv) > 1 else "tmp/ref.wav"

voice = win32com.client.Dispatch("SAPI.SpVoice")
zh = [v for v in voice.GetVoices() if "Chinese" in v.GetDescription() or "中文" in v.GetDescription()]
if not zh:
    print("没有中文语音，可用语音：")
    for v in voice.GetVoices():
        print(" -", v.GetDescription())
    sys.exit(2)
voice.Voice = zh[0]

stream = win32com.client.Dispatch("SAPI.SpFileStream")
stream.Format.Type = 34  # SAFT22kHz16BitMono
stream.Open(OUT, 3)
voice.AudioOutputStream = stream
voice.Speak(TEXT)
stream.Close()
print("reference ready:", OUT, "voice:", zh[0].GetDescription())
