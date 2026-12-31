import type Database from 'better-sqlite3';
import { removeVietnameseTones } from '@shared/utils/vietnamese';
import { hashPassword } from './crypto';
import { saveSettings } from './connection';

/**
 * Seeds the ISOLATED demo profile (%LOCALAPPDATA%\SmartPOS\demo\database\smartpos.db)
 * with rich Vietnamese sanitary ware showroom data.
 * NEVER called on the production database!
 */
export function seedDemoProfileIfEmpty(db: Database.Database): void {
  const existingUsers = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (existingUsers > 0) return;

  const tx = db.transaction(() => {
    const ownerRole = db.prepare("SELECT id FROM roles WHERE code = 'owner'").get() as { id: number };
    const cashierRole = db.prepare("SELECT id FROM roles WHERE code = 'cashier'").get() as { id: number };
    const warehouseRole = db.prepare("SELECT id FROM roles WHERE code = 'warehouse'").get() as { id: number };
    const installerRole = db.prepare("SELECT id FROM roles WHERE code = 'installer'").get() as { id: number };

    const adminHash = hashPassword('admin123');
    const pinHash = hashPassword('1234');
    const staffHash = hashPassword('123456');

    const adminId = Number(
      db
        .prepare(
          `INSERT INTO users (username, password_hash, approval_pin_hash, full_name, phone, role_id)
           VALUES ('admin', ?, ?, 'Nguyễn Minh Khang (Chủ showroom)', '0909123456', ?)`
        )
        .run(adminHash, pinHash, ownerRole.id).lastInsertRowid
    );
    const cashierId = Number(
      db
        .prepare(
          `INSERT INTO users (username, password_hash, full_name, phone, role_id)
           VALUES ('thungan', ?, 'Trần Thị Mai (Thu ngân)', '0908222333', ?)`
        )
        .run(staffHash, cashierRole.id).lastInsertRowid
    );
    db.prepare(
      `INSERT INTO users (username, password_hash, full_name, phone, role_id)
       VALUES ('kho', ?, 'Lê Văn Hùng (Thủ kho)', '0907333444', ?)`
    ).run(staffHash, warehouseRole.id);
    const techId = Number(
      db
        .prepare(
          `INSERT INTO users (username, password_hash, full_name, phone, role_id)
           VALUES ('tholap', ?, 'Phạm Quốc Bảo (Kỹ thuật lắp đặt)', '0906444555', ?)`
        )
        .run(staffHash, installerRole.id).lastInsertRowid
    );

    // Brands
    const brandIds: Record<string, number> = {};
    for (const [code, name, country, w] of [
      ['TOTO', 'TOTO', 'Nhật Bản', 24],
      ['INAX', 'INAX', 'Nhật Bản', 24],
      ['GROHE', 'Grohe', 'Đức', 60],
      ['VIGLACERA', 'Viglacera', 'Việt Nam', 36],
      ['CAESAR', 'Caesar', 'Đài Loan', 24],
      ['ARISTON', 'Ariston', 'Ý', 84],
    ] as const) {
      brandIds[code] = Number(
        db
          .prepare('INSERT INTO brands (code, name, country, warranty_default_months) VALUES (?, ?, ?, ?)')
          .run(code, name, country, w).lastInsertRowid
      );
    }

    // Suppliers
    const supToto = Number(
      db
        .prepare(
          `INSERT INTO suppliers (code, name, name_unsigned, phone, address, tax_code, contact_person, payment_terms_days, breakage_policy, debt_balance)
           VALUES ('NCC-001', 'NPP Thiết Bị Vệ Sinh Minh Long', ?, '02838112233', '456 Lý Thường Kiệt, Q.10, TP.HCM', '0312345678', 'Anh Tuấn', 30, 'Đổi mới 100% sứ nứt vỡ trong 48h nhận hàng', 12500000)`
        )
        .run(removeVietnameseTones('NPP Thiết Bị Vệ Sinh Minh Long')).lastInsertRowid
    );
    const supInax = Number(
      db
        .prepare(
          `INSERT INTO suppliers (code, name, name_unsigned, phone, address, tax_code, contact_person, payment_terms_days, breakage_policy, debt_balance)
           VALUES ('NCC-002', 'Tổng Kho LIXIL INAX Miền Nam', ?, '02839445566', '120 Cộng Hòa, Tân Bình, TP.HCM', '0309988776', 'Chị Lan', 15, 'Kiểm kiện tại kho, bù phụ kiện trong 72h', 0)`
        )
        .run(removeVietnameseTones('Tổng Kho LIXIL INAX Miền Nam')).lastInsertRowid
    );

    const catByCode = (code: string) =>
      (db.prepare('SELECT id FROM categories WHERE code = ?').get(code) as { id: number }).id;
    const whShowroom = (db.prepare("SELECT id FROM warehouses WHERE code = 'KHO_SHOWROOM'").get() as { id: number }).id;
    const whSellable = (db.prepare("SELECT id FROM warehouses WHERE code = 'KHO_BAN'").get() as { id: number }).id;

    // Warehouse locations
    for (const [whId, zone, aisle, rack, bin, loc] of [
      [whShowroom, 'A', '01', '01', '01', 'SR-A01-K01-O01'],
      [whShowroom, 'A', '01', '02', '01', 'SR-A01-K02-O01'],
      [whShowroom, 'B', '02', '01', '01', 'SR-B02-K01-O01'],
      [whSellable, 'K', '01', '01', '01', 'KB-K01-K01-O01'],
    ] as const) {
      db.prepare(
        'INSERT OR IGNORE INTO warehouse_locations (warehouse_id, zone, aisle, rack, bin, location_code) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(whId, zone, aisle, rack, bin, loc);
    }

    // Products (Sanitary ware catalog with rich technical specs)
    const demoProducts = [
      {
        sku: 'BC-TOTO-MS885',
        barcode: '8936001000011',
        mfg: 'MS885DT8',
        name: 'Bồn cầu 1 khối TOTO MS885DT8 nắp đóng êm',
        cat: 'BON_CAU',
        brand: 'TOTO',
        sup: supToto,
        type: 'standard',
        color: 'Trắng sứ',
        material: 'Sứ Cefiontect chống bám bẩn',
        dim: '701 x 387 x 645 mm',
        unit: 'Cái',
        cost: 2400000,
        retail: 3200000,
        floor: 2800000,
        min: 3,
        target: 10,
        loc: 'SR-A01-K01-O01',
        warranty: 24,
        spec: { flush_center_mm: '305mm', drain_direction: 'Thoát sàn', seat_type: 'Nắp đóng êm TC600VS' },
        qtySellable: 12,
        qtyDisplay: 1,
        qtyDefective: 0,
      },
      {
        sku: 'LV-TOTO-LT710',
        barcode: '8936001000028',
        mfg: 'LT710CS',
        name: 'Chậu lavabo đặt bàn TOTO LT710CS',
        cat: 'LAVABO',
        brand: 'TOTO',
        sup: supToto,
        type: 'standard',
        color: 'Trắng sứ',
        material: 'Sứ cao cấp',
        dim: '500 x 450 x 145 mm',
        unit: 'Cái',
        cost: 800000,
        retail: 1200000,
        floor: 1000000,
        min: 4,
        target: 12,
        loc: 'SR-A01-K02-O01',
        warranty: 24,
        spec: { mount_type: 'Đặt bàn', cutout_size: '470 x 420 mm', faucet_holes: '1 lỗ' },
        qtySellable: 15,
        qtyDisplay: 1,
        qtyDefective: 1,
      },
      {
        sku: 'VC-TOTO-TLG04301',
        barcode: '8936001000035',
        mfg: 'TLG04301V',
        name: 'Vòi chậu lavabo nóng lạnh TOTO TLG04301V',
        cat: 'VOI_CHAU',
        brand: 'TOTO',
        sup: supToto,
        type: 'standard',
        color: 'Crom bóng',
        material: 'Đồng thau mạ Niken-Crom',
        dim: 'Cao 158 mm',
        unit: 'Cái',
        cost: 650000,
        retail: 950000,
        floor: 800000,
        min: 5,
        target: 15,
        loc: 'SR-B02-K01-O01',
        warranty: 24,
        spec: { hot_cold: 'Nóng lạnh', pressure_bar: '0.05 ~ 0.75 MPa', install_type: 'Gắn chậu 1 lỗ' },
        qtySellable: 18,
        qtyDisplay: 1,
        qtyDefective: 0,
      },
      {
        sku: 'SC-GROHE-27296',
        barcode: '8936001000042',
        mfg: '27296002',
        name: 'Sen cây tắm đứng nhiệt độ Grohe Euphoria 27296002',
        cat: 'SEN_CAY',
        brand: 'GROHE',
        sup: supToto,
        type: 'standard',
        color: 'Crom StarLight',
        material: 'Đồng mạ Crom 3 lớp',
        dim: 'Bát sen Ø260 mm',
        unit: 'Bộ',
        cost: 5200000,
        retail: 7200000,
        floor: 6400000,
        min: 2,
        target: 6,
        loc: 'SR-B02-K01-O01',
        warranty: 60,
        spec: { hot_cold: 'Nóng lạnh ổn nhiệt', pressure_bar: '1.0 ~ 5.0 bar', install_type: 'Gắn tường nổi' },
        qtySellable: 6,
        qtyDisplay: 1,
        qtyDefective: 0,
      },
      {
        sku: 'BC-INAX-AC969',
        barcode: '8936001000059',
        mfg: 'AC-969VN',
        name: 'Bồn cầu 1 khối INAX AC-969VN Aqua Ceramic',
        cat: 'BON_CAU',
        brand: 'INAX',
        sup: supInax,
        type: 'standard',
        color: 'Trắng',
        material: 'Sứ Aqua Ceramic',
        dim: '727 x 394 x 653 mm',
        unit: 'Cái',
        cost: 3000000,
        retail: 4000000,
        floor: 3700000,
        min: 3,
        target: 8,
        loc: 'SR-A01-K01-O01',
        warranty: 24,
        spec: { flush_center_mm: '300mm', drain_direction: 'Thoát sàn', seat_type: 'Nắp đóng êm' },
        qtySellable: 6,
        qtyDisplay: 1,
        qtyDefective: 1,
      },
      {
        sku: 'BNL-ARISTON-SL2',
        barcode: '8936001000066',
        mfg: 'SL2-30R-MT',
        name: 'Bình nóng lạnh Ariston Slim2 30R 30L (quản lý Serial)',
        cat: 'BINH_NONG_LANH',
        brand: 'ARISTON',
        sup: supInax,
        type: 'standard',
        color: 'Trắng - Đen',
        material: 'Bình tráng men Titan',
        dim: '757 x 331 x 341 mm',
        unit: 'Chiếc',
        cost: 2450000,
        retail: 3350000,
        floor: 2950000,
        min: 2,
        target: 8,
        loc: 'KB-K01-K01-O01',
        warranty: 84,
        trackSerial: 1,
        spec: { power_supply: '220V / 2500W', warranty_component_note: 'Bình chứa 7 năm, thanh đốt 2 năm' },
        qtySellable: 5,
        qtyDisplay: 0,
        qtyDefective: 0,
      },
      {
        sku: 'PK-XIPHONG-32',
        barcode: '8936001000073',
        mfg: 'XP-INOX304',
        name: 'Xi phông ống thải chữ P Inox 304 chống hôi',
        cat: 'VAT_TU_LAP',
        brand: 'VIGLACERA',
        sup: supInax,
        type: 'standard',
        color: 'Inox mờ',
        material: 'Inox 304',
        dim: 'Ø32 mm',
        unit: 'Bộ',
        cost: 110000,
        retail: 220000,
        floor: 160000,
        min: 10,
        target: 30,
        loc: 'SR-B02-K01-O01',
        warranty: 12,
        spec: {},
        qtySellable: 35,
        qtyDisplay: 0,
        qtyDefective: 0,
      },
      {
        sku: 'PK-DAYCAP-60',
        barcode: '8936001000080',
        mfg: 'DC-60CM',
        name: 'Dây cấp nước chịu áp Inox 304 dài 60cm',
        cat: 'VAT_TU_LAP',
        brand: 'VIGLACERA',
        sup: supInax,
        type: 'standard',
        color: 'Bạc',
        material: 'Lưới Inox 304 lõi EPDM',
        dim: 'Dài 60 cm, ren G1/2',
        unit: 'Sợi',
        cost: 35000,
        retail: 75000,
        floor: 55000,
        min: 20,
        target: 60,
        loc: 'SR-B02-K01-O01',
        warranty: 12,
        spec: {},
        qtySellable: 60,
        qtyDisplay: 0,
        qtyDefective: 0,
      },
      {
        sku: 'PK-VANKHOA-T',
        barcode: '8936001000097',
        mfg: 'VK-T304',
        name: 'Van khóa chia nước chữ T Inox 304',
        cat: 'VAT_TU_LAP',
        brand: 'VIGLACERA',
        sup: supInax,
        type: 'standard',
        color: 'Inox mờ',
        material: 'Inox 304',
        dim: 'Ren 21 mm',
        unit: 'Cái',
        cost: 60000,
        retail: 130000,
        floor: 95000,
        min: 15,
        target: 40,
        loc: 'SR-B02-K01-O01',
        warranty: 12,
        spec: {},
        qtySellable: 40,
        qtyDisplay: 0,
        qtyDefective: 0,
      },
      {
        sku: 'GUONG-LED-6080',
        barcode: '8936001000103',
        mfg: 'GL-6080-TT',
        name: 'Gương phòng tắm LED cảm ứng sấy kính 60x80cm',
        cat: 'GUONG',
        brand: 'CAESAR',
        sup: supToto,
        type: 'standard',
        color: 'Ánh sáng 3 chế độ',
        material: 'Phôi gương Bỉ 5mm chống ố',
        dim: '600 x 800 mm',
        unit: 'Cái',
        cost: 950000,
        retail: 1650000,
        floor: 1350000,
        min: 2,
        target: 6,
        loc: 'SR-A01-K02-O01',
        warranty: 24,
        spec: { power_supply: '220V - IP44 chống ẩm', needs_tech_check: true, tech_check_note: 'Cần kiểm tra dây nguồn chờ phía sau gương' },
        qtySellable: 2,
        qtyDisplay: 1,
        qtyDefective: 0,
      },
    ];

    const prodIds: Record<string, number> = {};
    for (const p of demoProducts) {
      const id = Number(
        db
          .prepare(
            `INSERT INTO products (
              sku, barcode, manufacturer_code, name, name_unsigned, category_id, brand_id, supplier_id,
              product_type, color, material, dimensions, unit, spec_json,
              purchase_price, cost_price, retail_price, floor_price, min_stock, target_stock,
              default_location_code, warranty_months, track_serial
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            p.sku,
            p.barcode,
            p.mfg,
            p.name,
            removeVietnameseTones(`${p.name} ${p.sku} ${p.mfg} ${p.color}`),
            catByCode(p.cat),
            brandIds[p.brand],
            p.sup,
            p.type,
            p.color,
            p.material,
            p.dim,
            p.unit,
            JSON.stringify(p.spec),
            p.cost,
            p.cost,
            p.retail,
            p.floor,
            p.min,
            p.target,
            p.loc,
            p.warranty,
            p.trackSerial ?? 0
          ).lastInsertRowid
      );
      prodIds[p.sku] = id;

      db.prepare(
        `INSERT INTO inventory_balances (product_id, warehouse_id, location_code, qty_sellable, qty_display, qty_defective)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(id, whShowroom, p.loc, p.qtySellable, p.qtyDisplay, p.qtyDefective);

      db.prepare(
        `INSERT INTO inventory_movements (voucher_type, voucher_code, product_id, warehouse_id, bucket, qty_delta, balance_after, unit_cost, reason, created_by)
         VALUES ('initial_import', 'NK-DAUKY-DEMO', ?, ?, 'sellable', ?, ?, ?, 'Tồn kho đầu kỳ dữ liệu mẫu', ?)`
      ).run(id, whShowroom, p.qtySellable, p.qtySellable, p.cost, adminId);
    }

    // Combo product: Bộ thiết bị phòng tắm tiêu chuẩn TOTO (5.000.000đ = 1 BC + 1 LV + 1 Vòi)
    const comboId = Number(
      db
        .prepare(
          `INSERT INTO products (
            sku, barcode, manufacturer_code, name, name_unsigned, category_id, brand_id, supplier_id,
            product_type, color, material, dimensions, unit, spec_json,
            purchase_price, cost_price, retail_price, floor_price, min_stock, target_stock,
            default_location_code, warranty_months
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'combo_assembled', 'Trắng / Crom', 'Sứ & Đồng mạ Crom', 'Trọn bộ 3 món', 'Bộ', '{}', ?, ?, ?, ?, 2, 5, 'SR-A01-K01-O01', 24)`
        )
        .run(
          'CB-PT-TOTO01',
          '8936001990011',
          'COMBO-TOTO-3IN1',
          'Combo Bộ Phòng Tắm TOTO Tiêu Chuẩn (Bồn cầu + Lavabo + Vòi)',
          removeVietnameseTones('Combo Bộ Phòng Tắm TOTO Tiêu Chuẩn Bồn cầu Lavabo Vòi CB-PT-TOTO01'),
          catByCode('BON_CAU'),
          brandIds['TOTO'],
          supToto,
          3850000,
          3850000,
          5000000,
          4500000
        ).lastInsertRowid
    );
    prodIds['CB-PT-TOTO01'] = comboId;
    db.prepare(
      'INSERT INTO product_combo_items (combo_product_id, component_product_id, quantity, is_included_in_box) VALUES (?, ?, 1, 1)'
    ).run(comboId, prodIds['BC-TOTO-MS885']);
    db.prepare(
      'INSERT INTO product_combo_items (combo_product_id, component_product_id, quantity, is_included_in_box) VALUES (?, ?, 1, 1)'
    ).run(comboId, prodIds['LV-TOTO-LT710']);
    db.prepare(
      'INSERT INTO product_combo_items (combo_product_id, component_product_id, quantity, is_included_in_box) VALUES (?, ?, 1, 1)'
    ).run(comboId, prodIds['VC-TOTO-TLG04301']);

    // Compatible Accessories suggestions (xi phông, dây cấp, van khóa)
    db.prepare(
      "INSERT INTO product_accessories (product_id, accessory_product_id, relation_type, default_qty, note) VALUES (?, ?, 'recommended', 1, 'Cần lắp cho chậu lavabo')"
    ).run(prodIds['LV-TOTO-LT710'], prodIds['PK-XIPHONG-32']);
    db.prepare(
      "INSERT INTO product_accessories (product_id, accessory_product_id, relation_type, default_qty, note) VALUES (?, ?, 'recommended', 2, 'Cấp nước nóng/lạnh cho vòi chậu')"
    ).run(prodIds['VC-TOTO-TLG04301'], prodIds['PK-DAYCAP-60']);
    db.prepare(
      "INSERT INTO product_accessories (product_id, accessory_product_id, relation_type, default_qty, note) VALUES (?, ?, 'compatible', 1, 'Van khóa riêng cho bồn cầu')"
    ).run(prodIds['BC-TOTO-MS885'], prodIds['PK-VANKHOA-T']);

    // Serials for Ariston water heater
    for (let i = 1; i <= 5; i++) {
      db.prepare(
        "INSERT INTO product_serials (product_id, serial_number, warehouse_id, status) VALUES (?, ?, ?, 'in_stock')"
      ).run(prodIds['BNL-ARISTON-SL2'], `ARST-2026-000${i}`, whShowroom);
    }

    // Customers & Projects
    const plContractor = (db.prepare("SELECT id FROM price_lists WHERE code = 'NHA_THAU'").get() as { id: number }).id;
    const plPlumber = (db.prepare("SELECT id FROM price_lists WHERE code = 'THO'").get() as { id: number }).id;

    // Seed sample contractor price list items (5% off retail)
    for (const sku of Object.keys(prodIds)) {
      const pRow = db.prepare('SELECT id, retail_price FROM products WHERE id = ?').get(prodIds[sku]) as {
        id: number;
        retail_price: number;
      };
      db.prepare('INSERT OR IGNORE INTO price_list_items (price_list_id, product_id, price) VALUES (?, ?, ?)').run(
        plContractor,
        pRow.id,
        Math.round((pRow.retail_price * 0.94) / 10000) * 10000
      );
      db.prepare('INSERT OR IGNORE INTO price_list_items (price_list_id, product_id, price) VALUES (?, ?, ?)').run(
        plPlumber,
        pRow.id,
        Math.round((pRow.retail_price * 0.96) / 10000) * 10000
      );
    }

    const cust1 = Number(
      db
        .prepare(
          `INSERT INTO customers (code, name, name_unsigned, phone, address, customer_group, price_list_id, debt_limit, total_spent)
           VALUES ('KH-0001', 'Anh Hoàng Văn Nam', ?, '0912345678', '18 Đường số 7, Thảo Điền, TP. Thủ Đức', 'contractor', ?, 50000000, 14350000)`
        )
        .run(removeVietnameseTones('Anh Hoàng Văn Nam'), plContractor).lastInsertRowid
    );
    const cust2 = Number(
      db
        .prepare(
          `INSERT INTO customers (code, name, name_unsigned, phone, address, customer_group, debt_limit, total_spent)
           VALUES ('KH-0002', 'Chị Nguyễn Ngọc Lan', ?, '0987654321', '72 Phan Xích Long, Phú Nhuận, TP.HCM', 'retail', 10000000, 7200000)`
        )
        .run(removeVietnameseTones('Chị Nguyễn Ngọc Lan')).lastInsertRowid
    );

    const proj1 = Number(
      db
        .prepare(
          `INSERT INTO projects (code, customer_id, name, address, receiver_name, receiver_phone, price_list_id, status, estimated_install_fee, notes)
           VALUES ('CT-0001', ?, 'Nhà phố 2 phòng tắm - Thảo Điền', '18 Đường số 7, Thảo Điền, TP. Thủ Đức', 'Anh Nam (Chủ nhà)', '0912345678', ?, 'in_progress', 1000000, 'Giao 2 đợt theo tiến độ ốp lát')`
        )
        .run(cust1, plContractor).lastInsertRowid
    );

    // Open initial shift for demo
    const shiftId = Number(
      db
        .prepare(
          `INSERT INTO shifts (code, user_id, terminal_name, warehouse_id, opening_cash, cash_in_total, expected_cash, bank_total, status)
           VALUES ('CA-DEMO-001', ?, 'POS-QUAY-01', ?, 5000000, 7200000, 12200000, 3350000, 'open')`
        )
        .run(cashierId, whShowroom).lastInsertRowid
    );

    // Sample completed retail invoice so Dashboard has real data in Demo mode
    const inv1 = Number(
      db
        .prepare(
          `INSERT INTO sales_orders (
            code, doc_type, status, delivery_status, payment_status, install_status,
            customer_id, warehouse_id, shift_id, subtotal, grand_total,
            delivered_goods_total, paid_total, debt_amount, cost_total, gross_profit, created_by
          ) VALUES ('HD-DEMO-0001', 'pos_invoice', 'completed', 'delivered', 'paid', 'none', ?, ?, ?, 7200000, 7200000, 7200000, 7200000, 0, 5200000, 2000000, ?)`
        )
        .run(cust2, whShowroom, shiftId, cashierId).lastInsertRowid
    );
    db.prepare(
      `INSERT INTO sales_order_items (
        order_id, product_id, product_sku, product_name, unit, qty_ordered, qty_delivered,
        list_price, unit_price, floor_price, cost_price_snapshot, net_unit_price, line_total
      ) VALUES (?, ?, 'SC-GROHE-27296', 'Sen cây tắm đứng nhiệt độ Grohe Euphoria 27296002', 'Bộ', 1, 1, 7200000, 7200000, 6400000, 5200000, 7200000, 7200000)`
    ).run(inv1, prodIds['SC-GROHE-27296']);

    const pay1 = Number(
      db
        .prepare(
          `INSERT INTO payments (code, payment_type, direction, method, cash_amount, amount, tendered_amount, change_amount, customer_id, order_id, shift_id, created_by)
           VALUES ('PT-DEMO-0001', 'sale_payment', 'in', 'cash', 7200000, 7200000, 7200000, 0, ?, ?, ?, ?)`
        )
        .run(cust2, inv1, shiftId, cashierId).lastInsertRowid
    );
    db.prepare(
      `INSERT INTO cashbook_entries (code, account, direction, amount, category, payment_id, shift_id, reference_code, note, created_by)
       VALUES ('SQ-DEMO-0001', 'cash', 'in', 7200000, 'Thu bán hàng', ?, ?, 'HD-DEMO-0001', 'Thu tiền mặt đơn HD-DEMO-0001', ?)`
    ).run(pay1, shiftId, cashierId);

    // Sample Quotation for 2 bathrooms (11M VND) ready to convert or inspect
    const q1 = Number(
      db
        .prepare(
          `INSERT INTO quotations (code, version, customer_id, project_id, warehouse_id, valid_until, subtotal, install_fee, total_amount, status, created_by)
           VALUES ('BG-DEMO-0001', 1, ?, ?, ?, date('now', '+15 days'), 10000000, 1000000, 11000000, 'sent', ?)`
        )
        .run(cust1, proj1, whShowroom, adminId).lastInsertRowid
    );
    db.prepare(
      `INSERT INTO quotation_items (quotation_id, room_name, product_id, product_sku, product_name, unit, quantity, unit_price, line_total)
       VALUES (?, 'Phòng tắm tầng 1', ?, 'CB-PT-TOTO01', 'Combo Bộ Phòng Tắm TOTO Tiêu Chuẩn (Bồn cầu + Lavabo + Vòi)', 'Bộ', 1, 5000000, 5000000)`
    ).run(q1, comboId);
    db.prepare(
      `INSERT INTO quotation_items (quotation_id, room_name, product_id, product_sku, product_name, unit, quantity, unit_price, line_total)
       VALUES (?, 'Phòng tắm tầng 2', ?, 'CB-PT-TOTO01', 'Combo Bộ Phòng Tắm TOTO Tiêu Chuẩn (Bồn cầu + Lavabo + Vòi)', 'Bộ', 1, 5000000, 5000000)`
    ).run(q1, comboId);

    // Sample Warranty ticket
    db.prepare(
      `INSERT INTO warranties (code, customer_id, customer_name, customer_phone, product_id, product_name, serial_number, purchase_date, brand_warranty_until, issue_description, status, assigned_to, promised_return_date, created_by)
       VALUES ('BH-DEMO-0001', ?, 'Chị Nguyễn Ngọc Lan', '0987654321', ?, 'Sen cây tắm đứng nhiệt độ Grohe Euphoria 27296002', 'GRH-2026-8891', date('now', '-30 days'), date('now', '+1795 days'), 'Núm chuyển chế độ hơi cứng khi mở nước nóng', 'assigned_tech', ?, date('now', '+2 days'), ?)`
    ).run(cust2, prodIds['SC-GROHE-27296'], techId, cashierId);

    // Mark demo setup completed with realistic demo store info
    saveSettings(db, {
      store_name: 'SHOWROOM THIẾT BỊ VỆ SINH AN PHÁT (DỮ LIỆU MẪU)',
      store_tagline: 'Chuyên phân phối TOTO • INAX • Grohe • Viglacera chính hãng',
      store_phone: '0909 123 456',
      store_address: '268 Nguyễn Thị Minh Khai, Quận 3, TP. Hồ Chí Minh',
      store_tax_code: '0316888999',
      bank_bin: '970436',
      bank_name: 'Vietcombank',
      bank_account_number: '0071001234567',
      bank_account_name: 'CONG TY TNHH TBVS AN PHAT',
      setup_completed: true,
      profile_mode: 'demo',
    });
  });

  tx();
}
