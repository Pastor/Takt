module tb;
logic clk=0, rst_n=0, en=1;
logic result, is_done;
scenario dut(.clk(clk),.rst_n(rst_n),.en(en),.result(result),.is_done(is_done));
always #5 clk=~clk;
initial begin
    @(posedge clk);
    rst_n <= 1'b1;
    for (int tick=1; tick<=4; tick++) begin
        @(posedge clk);
        #1 $display("TICK %0d time=%0t rst=%0d en=%0d state=%0d dwell=%0d result=%0d",tick,$time,rst_n,en,dut.state,dut.scenario_takt_dwell,result);
    end
    $finish;
end
endmodule
