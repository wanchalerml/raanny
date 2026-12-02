-- States the first seed did not have (#ux-all "ยังไม่ได้ตรวจ"): verification approved / pending / juristic,
-- a review queue with items, pay runs with lines (paid + 50 ทวิ, priced), and a signed-in user who is not a partner yet.
-- Encrypted columns hold a placeholder: no page decrypts them (only the bank-file export does).
-- Sessions: juristic partner ui-juristic-session-token-0123456789abcd · not yet a partner ui-newuser-session-token-0123456789abcdef

-- KRUA (p_ui): approved individual KYC + bank
INSERT OR IGNORE INTO files (id,partner_id,purpose,r2_key,content_type,size_bytes,created_at) VALUES
 ('f_ui_id','p_ui','id_card','e2e/p_ui/id.jpg','image/jpeg',120000,1794027600000),
 ('f_ui_self','p_ui','selfie','e2e/p_ui/selfie.jpg','image/jpeg',110000,1794027600000);
INSERT OR IGNORE INTO partner_kyc (id,partner_id,type,legal_name,tax_id_enc,tax_id_hash,tax_id_last4,branch_code,address,vat_registered,file_ids,status,submitted_at,reviewed_by,reviewed_at) VALUES
 ('kyc_ui','p_ui','individual','นางสาวครูเอ บัญชีง่าย','v1.e2e-placeholder-not-a-real-ciphertext','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','1234',NULL,'99/1 ถนนพหลโยธิน แขวงลาดยาว เขตจตุจักร กรุงเทพมหานคร 10900',0,'["f_ui_id","f_ui_self"]','approved',1794027600000,'admin@example.test',1794031200000);
INSERT OR IGNORE INTO partner_bank_accounts (id,partner_id,bank_code,account_no_enc,account_last4,account_name,book_file_id,status,submitted_at,reviewed_by,reviewed_at) VALUES
 ('bank_ui','p_ui','004','v1.e2e-placeholder-not-a-real-ciphertext','5678','นางสาวครูเอ บัญชีง่าย',NULL,'approved',1794027600000,'admin@example.test',1794031200000);

-- a pay run already paid (with a 50 ทวิ) and one waiting for approval
INSERT OR IGNORE INTO payout_batches (id,pay_date,status,gross_satang,wht_satang,vat_satang,net_satang,priced_at,approved_by,approved_at,created_at) VALUES
 ('pb_done','2026-10-30','done',110700,3321,0,107379,1794027600000,'approver@example.test',1794027600000,1794027600000),
 ('pb_priced','2026-11-30','priced',68504,2055,0,66449,1794027600000,NULL,NULL,1794027600000);
INSERT OR IGNORE INTO payout_items (id,batch_id,partner_id,kyc_id,bank_account_id,payee_name,payee_type,gross_satang,wht_rate_bp,wht_satang,vat_satang,net_satang,expense_ref,status,paid_at,bank_ref,bisedd_sync,wht_cert_no,wht_issued_at,wht_pdf_url,created_at,updated_at) VALUES
 ('pi_done','pb_done','p_ui','kyc_ui','bank_ui','นางสาวครูเอ บัญชีง่าย','individual',110700,300,3321,0,107379,'EXP-2610-0001','paid',1794027600000,'KBANK-REF-0001','done','WT2026100001',1794027600000,'https://bisedd.com/wht/WT2026100001.pdf',1794027600000,1794027600000),
 ('pi_priced','pb_priced','p_ui','kyc_ui','bank_ui','นางสาวครูเอ บัญชีง่าย','individual',68504,300,2055,0,66449,'EXP-2611-0001','priced',NULL,NULL,NULL,NULL,NULL,NULL,1794027600000,1794027600000);
INSERT OR IGNORE INTO ledger_entries (id,partner_id,kind,amount_satang,entry_date,ref_table,ref_id,created_at) VALUES
 ('le_ui_payout','p_ui','payout',-110700,'2026-10-30','payout_items','pi_done',1794027600000);

-- SHOP (p_jur): a VAT-registered company whose papers wait in the review queue
INSERT OR IGNORE INTO users (id,provider,provider_sub,email,display_name,created_at) VALUES ('u_jur','google','jur-sub','shop@example.test','ร้านตัวอย่าง',1794027600000);
INSERT OR IGNORE INTO sessions (token_hash,user_id,kind,created_at,expires_at) VALUES ('8d3ebd5a83bd47820d27b2023390d03e60237dbdf939c02ba0c68dbf0d9ad7e0','u_jur','partner',1794027600000,4102444800000);
INSERT OR IGNORE INTO partners (id,user_id,type,display_name,status,agreement_version,agreed_at,adult_confirmed,created_at,updated_at) VALUES ('p_jur','u_jur','juristic','บริษัท ร้านตัวอย่าง จำกัด','active','2026-11-draft',1794027600000,1,1794027600000,1794027600000);
INSERT OR IGNORE INTO referral_codes (code,partner_id,is_primary,created_at) VALUES ('SHOP','p_jur',1,1794027600000);
INSERT OR IGNORE INTO files (id,partner_id,purpose,r2_key,content_type,size_bytes,created_at) VALUES
 ('f_jur_cert','p_jur','company_cert','e2e/p_jur/cert.pdf','application/pdf',300000,1794027600000),
 ('f_jur_dir','p_jur','director_id','e2e/p_jur/director.jpg','image/jpeg',130000,1794027600000),
 ('f_jur_vat','p_jur','vat_cert','e2e/p_jur/pp20.pdf','application/pdf',200000,1794027600000);
INSERT OR IGNORE INTO partner_kyc (id,partner_id,type,legal_name,tax_id_enc,tax_id_hash,tax_id_last4,branch_code,address,vat_registered,file_ids,status,submitted_at) VALUES
 ('kyc_jur','p_jur','juristic','บริษัท ร้านตัวอย่าง จำกัด (สำนักงานใหญ่) ชื่อยาวเพื่อดูการตัดบรรทัดบนมือถือ','v1.e2e-placeholder-not-a-real-ciphertext','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','0001','00000','1/23 หมู่ 4 ซอยทดสอบการแสดงผลที่อยู่ยาว ถนนวิภาวดีรังสิต แขวงจอมพล เขตจตุจักร กรุงเทพมหานคร 10900',1,'["f_jur_cert","f_jur_dir","f_jur_vat"]','pending',1794034800000);
INSERT OR IGNORE INTO partner_bank_accounts (id,partner_id,bank_code,account_no_enc,account_last4,account_name,book_file_id,status,submitted_at) VALUES
 ('bank_jur','p_jur','014','v1.e2e-placeholder-not-a-real-ciphertext','9012','บริษัท ร้านตัวอย่าง จำกัด',NULL,'pending',1794034800000);

-- signed in with Google but not a partner yet (partner_signup = staff_only)
INSERT OR IGNORE INTO users (id,provider,provider_sub,email,display_name,created_at) VALUES ('u_new','google','new-sub','new@example.test','ผู้ใช้ใหม่',1794027600000);
INSERT OR IGNORE INTO sessions (token_hash,user_id,kind,created_at,expires_at) VALUES ('1226afa439c96eabc640eb1212562b44f400c835e945bba1967a935f94cbd97c','u_new','partner',1794027600000,4102444800000);

-- (13 พ.ย. รอบ 2) verification rejected with long reasons, and a pay run Bisedd could not price yet
-- Session: rejected partner ui-rejected-session-token-0123456789abcd
INSERT OR IGNORE INTO users (id,provider,provider_sub,email,display_name,created_at) VALUES ('u_rej','google','rej-sub','rej@example.test','ผู้ถูกขอให้แก้',1794027600000);
INSERT OR IGNORE INTO sessions (token_hash,user_id,kind,created_at,expires_at) VALUES ('458d1d260d518ff91a648f3f0a0bacb3e3b96c07e02b6c9e1a4efb44b40421a3','u_rej','partner',1794027600000,4102444800000);
INSERT OR IGNORE INTO partners (id,user_id,type,display_name,status,agreement_version,agreed_at,adult_confirmed,created_at,updated_at) VALUES ('p_rej','u_rej','individual','ผู้ถูกขอให้แก้','active','2026-11-draft',1794027600000,1,1794027600000,1794027600000);
INSERT OR IGNORE INTO referral_codes (code,partner_id,is_primary,created_at) VALUES ('REJT','p_rej',1,1794027600000);
INSERT OR IGNORE INTO files (id,partner_id,purpose,r2_key,content_type,size_bytes,created_at) VALUES
 ('f_rej_id','p_rej','id_card','e2e/p_rej/id.jpg','image/jpeg',90000,1794027600000),
 ('f_rej_self','p_rej','selfie','e2e/p_rej/selfie.jpg','image/jpeg',90000,1794027600000);
INSERT OR IGNORE INTO partner_kyc (id,partner_id,type,legal_name,tax_id_enc,tax_id_hash,tax_id_last4,branch_code,address,vat_registered,file_ids,status,submitted_at,reviewed_by,reviewed_at,reject_reason) VALUES
 ('kyc_rej','p_rej','individual','นายทดสอบ ถูกขอให้แก้','v1.e2e-placeholder-not-a-real-ciphertext','cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc','4321',NULL,'55 ซอยทดสอบ ถนนทดสอบ แขวงทดสอบ เขตทดสอบ กรุงเทพมหานคร 10100',0,'["f_rej_id","f_rej_self"]','rejected',1794027600000,'admin@example.test',1794031200000,'รูปบัตรประชาชนเบลอจนอ่านเลข 13 หลักไม่ได้ และรูปคู่บัตรไม่เห็นใบหน้าชัด กรุณาถ่ายใหม่ในที่สว่าง ไม่มีแสงสะท้อนบนบัตร แล้วส่งตรวจอีกครั้ง');
INSERT OR IGNORE INTO partner_bank_accounts (id,partner_id,bank_code,account_no_enc,account_last4,account_name,book_file_id,status,submitted_at,reviewed_by,reviewed_at,reject_reason) VALUES
 ('bank_rej','p_rej','002','v1.e2e-placeholder-not-a-real-ciphertext','4444','ชื่อบัญชีไม่ตรงกับชื่อในบัตร',NULL,'rejected',1794027600000,'admin@example.test',1794031200000,'ชื่อบัญชีต้องตรงกับชื่อที่ยืนยันตัวตน (นายทดสอบ ถูกขอให้แก้) บัญชีร่วมหรือบัญชีนิติบุคคลอื่นใช้ไม่ได้');
INSERT OR IGNORE INTO payout_batches (id,pay_date,status,price_error,created_at) VALUES
 ('pb_err','2026-12-01','draft','Bisedd ตอบ 503 ขณะคำนวณหัก ณ ที่จ่าย (IC-05) จะลองใหม่ในรอบ cron ถัดไป · ข้อความยาวเพื่อดูการตัดบรรทัดบนจอแคบ',1794027600000);
INSERT OR IGNORE INTO payout_items (id,batch_id,partner_id,kyc_id,bank_account_id,payee_name,payee_type,gross_satang,status,created_at,updated_at) VALUES
 ('pi_err','pb_err','p_ui','kyc_ui','bank_ui','นางสาวครูเอ บัญชีง่าย','individual',52000,'draft',1794027600000,1794027600000);

-- (2 ธ.ค. #mcp-all-raanny) a registered Claude client, so the OAuth consent page (/oauth/authorize) can be checked
INSERT OR IGNORE INTO mcp_clients (id,name,redirect_uris,created_at) VALUES
 ('mcpc_e2eclaude0000000000','Claude','["https://claude.ai/api/mcp/auth_callback"]',1794027600000);
