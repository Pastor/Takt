// Ручной тестовый стенд портовых стрелок: чтение, запись и обе стороны inout.
// Проверяет наблюдаемые выходы и результат последнего чтения bus_i в sample.
`timescale 1ns / 1ps

module tb;
    logic clk = 0;
    logic rst_n = 0;
    logic en = 1;
    logic [7:0] sensor = 0;
    logic [7:0] bus_i = 0;
    logic [7:0] led;
    logic [7:0] bus_o;
    logic bus_we;
    logic is_done;

    port_arrows dut (.*);
    always #5 clk = ~clk;

    task automatic check_reset;
        if (led !== 0 || bus_o !== 0 || bus_we !== 0 || is_done !== 0)
            $fatal(1, "port_arrows: reset outputs");
        if (dut.port_arrows_sample !== 0 || dut.port_arrows_signed_sample !== 0)
            $fatal(1, "port_arrows: reset variables");
    endtask

    task automatic cycle(input logic [7:0] next_sensor, next_bus);
        logic [7:0] expected_led;
        @(negedge clk);
        sensor = next_sensor;
        bus_i = next_bus;
        expected_led = next_sensor + 8'd1;
        @(posedge clk);
        #1;
        if (led !== expected_led)
            $fatal(1, "port_arrows: sensor read / led write: got %0d expected %0d", led, expected_led);
        if (bus_o !== next_sensor || bus_we !== 1)
            $fatal(1, "port_arrows: inout write / strobe");
        if (dut.port_arrows_sample !== next_bus)
            $fatal(1, "port_arrows: inout read: got %0d expected %0d", dut.port_arrows_sample, next_bus);
        if (dut.port_arrows_signed_sample !== 0 || is_done !== 0)
            $fatal(1, "port_arrows: legacy comparison / active state");
    endtask

    initial begin
        $dumpfile("port_arrows.vcd");
        $dumpvars(0, tb);
        @(posedge clk);
        #1;
        check_reset();
        rst_n = 1;

        cycle(8'd0, 8'd7);
        cycle(8'd1, 8'd199);
        cycle(8'd127, 8'd3);
        cycle(8'd255, 8'd42); // u8: 255 + 1 даёт 0
        cycle(8'd254, 8'd0);
        cycle(8'd17, 8'd255);

        @(negedge clk);
        en = 0;
        sensor = 99;
        bus_i = 3;
        repeat (2) begin
            @(posedge clk);
            #1;
            if (led !== 18 || bus_o !== 17 || bus_we !== 1 || dut.port_arrows_sample !== 255)
                $fatal(1, "port_arrows: disabled clock enable must hold registers");
        end

        @(negedge clk);
        rst_n = 0; // сброс действует и при en=0
        @(posedge clk);
        #1;
        check_reset();
        rst_n = 1;
        en = 1;
        cycle(8'd230, 8'd17);
        $display("port_arrows_tb: OK (7 ticks, in/out/inout, u8 wrap, enable and reset)");
        $finish;
    end

    initial begin
        #500;
        $fatal(1, "port_arrows: timeout");
    end
endmodule
