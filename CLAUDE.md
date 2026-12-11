# Drinks

飲んだお酒を記録し、純アルコール量(g)で飲酒量を把握する Web アプリ(PWA)。自分専用。ひな形(`../app-template`)から作り、Books・Cinema・Wardrobe・Cards と同じ見た目と構成にそろえる。
主な使い道は、日々の量を記録し、1日平均が目安量(20g)とリスク基準(40g)に対してどうかを振り返ること。
画面は1つにまとめる(Overview・Comments・Log・Insights・Analysis を縦に並べ、右下の「+ Add Drink」でフォームを開く)。アプリの文言は英語、データの中身(お酒の名前、メモ、コメント)は日本語のままでよい。
共通のルールは `Resource/App Playbook.md` に従う。ここには、このアプリだけの決めごとを書く。このファイルが Drinks の決めごとの原本(旧仕様書 `Spec_261204.md` は Vault の `80_Archive/Alcohol Tracker/` に移す)。

## 進め方

- 返答は日本語。短く、結論から。一度に聞く決めごとは1つ
- 見た目は `design/Revolut.md`(暗いモノクロ)に従う。`style.css` は Cards と同じものに、このアプリの分を末尾に足す
- ビルド不要の HTML・CSS・JavaScript で作る(GitHub Pages でそのまま動く形)
- ファイルの削除と GitHub への公開は、実行前に必ず私に確認する
- 決めごとを変えるときは、先にこのファイルを直してから、アプリを直す
- 数字はデータからコードで計算する。医学的な診断や断定はしない

## データと鍵

- Supabase は Books と同じプロジェクト。表は `drinks_master`(お酒)、`drinks_records`(記録)、`drinks_comment`(Claude Comment)。ほかのアプリの表には触らない
- ログインした本人の行だけ読み書きできる(Row Level Security)。SQL の控えは `sql/drinks.sql`
- 書き出した JSON はリポジトリに入れない。このフォルダの外(`../../Data/`)に置く
- アプリに入れてよい Supabase の値は、Project URL と publishable key(`sb_publishable_`)だけ
- secret key(`sb_secret_`)は、アプリにもリポジトリにも、チャットにも入れない

## drinks_master テーブル(お酒)

`id`(text)、`user_id`、`name`、`volume_ml`(1杯の容量 ml)、`abv`(度数 %)、`created_at`、`updated_at`

- Name・Volume・ABV は必須。空欄なら保存せず、エラーを出す
- 名前と容量の両方が同じお酒は登録できない(名前が同じでも容量が違えば登録できる)
- 全角の括弧(())は半角に直して保存する
- 初期データは入れない

## drinks_records テーブル(記録)

`id`(text)、`user_id`、`kind`(drink / no_drinks)、`date`、`drink_id`、`name`・`volume_ml`・`abv`(記録した時点のお酒の写し)、`count`(杯数)、`grams`(純アルコール量)、`memo`、`created_at`、`updated_at`

- お酒の情報は記録に写して持つ。マスタを編集・削除しても、過去の記録は変わらない
- `kind` が no_drinks の記録は、`drink_id` から `grams` までを持たない(空)
- 日付は 2026-12-01 以降のみ。初期値は今日(日本時間)
- Count は 0.5 刻み、初期値 1
- No Drinks は、お酒の記録がある日には登録できない。No Drinks の日にお酒を記録すると、その日の No Drinks の記録を消し、その旨をお知らせで伝える
- 削除は2回押して確定する

## drinks_comment テーブル(Claude Comment)

`user_id`(1人1行)、`text`、`generated_at`、`updated_at`

## 計算のルール

- 純アルコール量(g)= 容量(ml)× 度数(%)÷ 100 × 0.8 × 杯数。小数第2位で四捨五入して保存し、表示は小数第1位まで(厚生労働省「健康に配慮した飲酒に関するガイドライン」)
- 集計の対象は 2026-12-01 以降。「今日」は日本時間で判断する。週の始まりは日曜日
- 日の区分(最初の記録の日から今日まで)
  - 飲んだ日: お酒の記録が1件以上ある日
  - 飲まなかった日: No Drinks を記録した日
  - 未記録の日: どちらの記録もない日。今日は、日が終わるまで未記録に数えない(記録を付ければ、通常どおり飲んだ日・飲まなかった日になる)
- 飲まなかった日の数え方は Explicit で固定する。No Drinks を記録した日だけを飲まなかった日に数え、未記録の日は1日平均の計算から外す
- 1日平均 = 期間の合計 ÷(飲んだ日 + 飲まなかった日)

## 基準値(固定。画面では変えない)

| 名前 | 値 | 意味 |
|---|---|---|
| Target(目安量) | 20g/日 | 節度ある適度な飲酒の量(厚生労働省 健康日本21) |
| Risk(リスク基準) | 40g/日 | 生活習慣病のリスクを高める量(男性) |
| Heavy Drinking(一時多量飲酒) | 60g/日 | 1日にこの量以上飲むと一時多量飲酒 |

- 目安量とリスク基準は1日平均で判定する。1日ごとの超過は参考として数える
- 1日平均の判定: 20g 以下「Within Target」、20g を超え 40g 未満「Over Target」、40g 以上「Over Risk」。色だけに頼らず、文字で示す

## Overview

- 期間を切り替える: This Week / This Month / Last 30 Days
- Today(今日の合計。未記録ならその旨)、Total、Daily Average(判定付き)、Drink-Free Days、Unrecorded Days、Days Over Target(20g 超)、Days Over Risk(40g 以上)、Heavy Drinking Days(60g 以上)
- 並べ方: スマホは2列、広い画面は4列

## Comments(Overview の下)

- 期間は Overview のタブと連動する(This Week / This Month / Last 30 Days)。Comments に専用のタブは置かない。見出しの右に、いまの期間を小さく出す
- 当てはまった文だけを出す。数字は、データからコードで計算する(Explicit のため、未記録の日は1日平均に入れない)。文は、日本語のです・ます調
- 該当する文がないタブは「No comments for this period.」と出す
- This Week(今週。日曜〜今日)
  1. 今週の1日平均と判定
  2. 先週との合計の比較
  3. 60g 以上の日(1回以上で出す)
  4. 連続して飲んだ日数(今日から、今日が未記録なら昨日から、さかのぼって数える。5日以上で出す)
  5. 記録がない日(1日以上で出す)
- This Month(今月。1日〜今日)
  1. 今月の1日平均と判定
  2. 目安量(20g)を超えた日数
  3. 60g 以上の日(1回以上で出す)
  4. 飲まなかった日(1日以上で出す)
  5. 記録がない日(1日以上で出す)
- Last 30 Days(直近30日)
  1. 直近30日の1日平均と判定
  2. 直近4週間で平均が最も多い曜日
  3. 60g 以上の日(1回以上で出す)
  4. 直近7日の記録がない日(1日以上で出す)

## Log(記録の一覧)

- 新しい日付順。日付ごとにまとめ、日ごとの合計を出す。No Drinks の日は「No Drinks」と出す
- 行を押すと詳細が開き、Edit・Delete を出す
- 表示件数: 常に3日分と「Show All (件数)」。件数の文字(N of M)は出さない

## 追加フォーム(+ Add Drink)

- Date、Drink(マスタから選ぶ。名前順で英語 A→Z が先、日本語はあいうえお順。名前と容量を併記)、Count、Memo
- 選んだ時点で純アルコール量をその場に出す
- 「No Drinks」のボタンで、選んだ日を飲まなかった日として記録する(お酒の記録がある日は押せない)
- マスタが空のときは「Add a drink in Manage Drinks first.」と出し、Manage Drinks を開くボタンを出す

## Insights

- Daily: 30日分の日別の棒グラフ。2026-12-30 までは 12/1〜12/30、12/31 以降は直近30日。20g・40g・60g の横線(ラベル付き)。飲まなかった日は「0」、未記録の日は「-」
- Monthly: 12か月分の、月ごとの1日平均。2027年11月までは 2026年12月〜2027年11月、それ以降は直近12か月。20g・40g・60g の横線
- By Weekday: 直近8週間の曜日ごとの平均。日曜〜土曜の順
- 棒には数値ラベルを付ける。数字が重なる場合(Daily)は、タップ・ホバーで出す。数字が点線(20g・40g・60g)に重なるときは、数字を点線の少し上にずらす
- 期間は固定(Daily は30日、Monthly は12か月、By Weekday は直近8週間)
- 棒の色は、値で3つに分ける。20g 以下は白、20g を超え 40g 未満は青のグラデーション(#1227fd → #6fa0ff)、40g 以上は紫のグラデーション(#6b2bd9 → #b99bff。Cinema の Drama と同じ色)。Revolut の「グラデーションは青だけ」の、このアプリだけの例外
- 各グラフの下に凡例を出す。順番は「40g or more」(リスク基準)、「20-40g」、「20g or less」で、中央寄せにする
- 20g・40g・60g の線のラベルは、棒に重ならないよう、グラフの左の余白(左端)に出す

## Analysis(いちばん下)

- Claude Comment(貼り付け方式)。使う手間があるので、いちばん下に置き、必要なときだけ使う
  - 「Copy Prompt」で、直近90日の日別の合計(飲んだ日・飲まなかった日・未記録の日の区別付き。今日がまだ未記録のときは、昨日まで)、基準値、依頼文をコピーする。依頼文は「傾向と無理のない改善のヒントを、日本語のです・ます調で。医学的な診断や断定はしない」
  - Claude のチャットで作った文章を、欄に貼って「Save Comment」で保存する。最後に保存したコメントと日時を出す
  - 「Open Project」ボタン(Copy Prompt・Paste Comment と同じ並び)で、このプロジェクトのページ(https://claude.ai/code/project/chan_01XTQWTuq5vCGBtt8EEX67bL)を新しいタブで開く。貼り付け先のチャットへ移る導線。ログインが必要なページなので、URL が公開されても中身は見られない
  - Claude API をアプリから直接呼ぶ形(Supabase Edge Function)は、今後の候補

## 画面の下(フッター)

- Manage Drinks · Export JSON · Sign Out
- Manage Drinks: 上に入力欄(Name、Volume、ABV と1杯あたりの g)、下にお酒の一覧。一覧の行を押すと、上の欄で編集・削除できる。削除は2回押して確定する

## 旧 Artifact からの取り込み

- 元データは旧 Artifact の db(お酒 9件、記録 15件。12/9 分まで。No Drinks 0件。設定とコメントは未保存)。`../../Data/Drinks Export_261210.json` に書き出した(261210)
- id は旧 Artifact のものをそのまま使う。項目名は `volumeMl` → `volume_ml`、`drinkId` → `drink_id`、`createdAt` / `updatedAt` → `created_at` / `updated_at`、`noDrinks` → `no_drinks` に直す
- 12/4 の Mug 350ml の2件は、2杯飲んだ記録なので、両方取り込む
- アプリの Import JSON で取り込み済み(261210。お酒 9件、記録 15件)。Import の機能は取り込みのあと 261210 に画面から外した。Export JSON は残す

## 公開

- 公開先(予定): `https://nyuki1230.github.io/Drinks/`(GitHub: `NYuki1230/Drinks`、Public、GitHub Pages)。`design/` と `.claude/` は公開しない(`.gitignore`)
- 変更したら、コミットして GitHub Desktop で Push する。1〜2分で反映される

## 今後の候補(見送り。261211 決定)

- 次の3つは、今は作らない。必要になったときに、都度追加する
- Claude Comment をボタン1つで作る(Supabase Edge Function に Claude API の鍵を置く)。API の費用がかかるため見送り。貼り付け方式のまま使う
- 基準値と Drink-Free Rule(No Record)を画面で変える
- よく飲むお酒の初期マスタ
